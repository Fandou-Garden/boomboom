//! Complete deterministic aim search; no match RNG or rendering crosses WASM.
#![forbid(unsafe_code)]

struct Terrain {
    width: usize,
    height: usize,
    mask: Vec<u8>,
}

impl Terrain {
    fn solid_rect(&self, x: i32, y: i32) -> bool {
        for py in y.max(0)..(y + 6).min(self.height as i32) {
            for px in x.max(0)..(x + 6).min(self.width as i32) {
                if self.mask[py as usize * self.width + px as usize] == 1 {
                    return true;
                }
            }
        }
        false
    }
}

struct Search<'a> {
    terrain: &'a Terrain,
    shot: &'a [f64],
    direction: f64,
}

impl Search<'_> {
    fn score(&self, angle: f64, force: f64) -> f64 {
        let s = self.shot;
        let rad = angle * std::f64::consts::PI / 180.0;
        let slope = s[2] * std::f64::consts::PI / 180.0;
        let dx = self.direction * 19.0;
        let dy = -31.0;
        let mut x = s[0] + dx * slope.cos() - dy * slope.sin() + self.direction * rad.cos() * 86.0;
        let mut y = s[1] + dx * slope.sin() + dy * slope.cos() - rad.sin() * 86.0;
        let mut vx = (force * rad.cos()).trunc() * self.direction;
        let mut vy = -(force * rad.sin()).trunc();
        let mut age = 0.0;
        let mut closest = f64::INFINITY;
        let mut outside = false;
        for _ in 0..(s[9] / 0.04).ceil() as usize {
            let start_x = x;
            let start_y = y;
            vx += ((s[5] * 240.0 - 2.0 * vx) / 10.0) * 0.04;
            vy += ((7000.0 - 2.0 * vy) / 10.0) * 0.04;
            x = (x + vx * 0.04).trunc();
            y = (y + vy * 0.04).trunc();
            age += 0.04;
            let dx = x - start_x;
            let dy = y - start_y;
            let substeps = (dx.hypot(dy) / 3.0).ceil().max(1.0) as usize;
            let mut hit = false;
            for i in 1..=substeps {
                let t = i as f64 / substeps as f64;
                let px = start_x + dx * t;
                let py = start_y + dy * t;
                let tx = px - s[3];
                let ty = py - (s[4] - 38.0);
                let actor = age > 0.07 && s[11] == 1.0 && tx * tx + ty * ty <= 36.0 * 36.0;
                let ground = !actor
                    && self
                        .terrain
                        .solid_rect(px.floor() as i32 - 3, py.floor() as i32 - 3);
                outside = !actor
                    && !ground
                    && (!(-60.0..=1903.0).contains(&px) || !(-2040.0..=1100.0).contains(&py));
                if actor || ground || outside {
                    x = px;
                    y = py;
                    hit = true;
                    break;
                }
            }
            if !hit {
                x = start_x + dx;
                y = start_y + dy;
            }
            // The engine tests closest only after a complete Euler step.
            closest = closest.min((x - s[3]).hypot(y - (s[4] - 38.0)));
            if hit {
                break;
            }
        }
        let score = closest + if outside { 600.0 } else { 0.0 };
        if score.is_finite() { score } else { 9999.0 }
    }
}

pub fn search_shot(
    width: f64,
    height: f64,
    runs: Vec<f64>,
    shot: Vec<f64>,
) -> Result<serde_json::Value, String> {
    if !width.is_finite()
        || !height.is_finite()
        || width.fract() != 0.0
        || height.fract() != 0.0
        || !(1.0..=4096.0).contains(&width)
        || !(1.0..=4096.0).contains(&height)
        || !runs.len().is_multiple_of(2)
        || shot.len() != 12
        || !shot.iter().all(|v| v.is_finite())
        || shot[..6].iter().any(|v| v.abs() > 8192.0)
        || shot[7] < 0.0
        || shot[8] > 90.0
        || shot[7] > shot[8]
        || shot[9] <= 0.0
        || shot[9] > 20.0
        || shot[10] < 300.0
        || shot[10] > 3000.0
        || (shot[11] != 0.0 && shot[11] != 1.0)
    {
        return Err("RangeError: Invalid search input".into());
    }
    let mut terrain = Terrain {
        width: width as usize,
        height: height as usize,
        mask: vec![0; (width * height) as usize],
    };
    let mut end = 0.0;
    for pair in runs.chunks_exact(2) {
        let start = pair[0];
        let length = pair[1];
        if !start.is_finite()
            || !length.is_finite()
            || start.fract() != 0.0
            || length.fract() != 0.0
            || start < end
            || length < 1.0
            || start + length > width * height
        {
            return Err("RangeError: Invalid terrain runs".into());
        }
        terrain.mask[start as usize..(start + length) as usize].fill(1);
        end = start + length;
    }
    let direction = if shot[3] < shot[0] { -1.0 } else { 1.0 };
    let search = Search {
        terrain: &terrain,
        shot: &shot,
        direction,
    };
    let mut best_angle = shot[6];
    let mut best_force = 1200.0;
    let mut best_score = f64::INFINITY;
    let mut angle = shot[7];
    while angle <= shot[8] {
        let mut force = 300.0;
        while force <= shot[10] {
            let score = search.score(angle, force) + (force - 1400.0).abs() * 0.002;
            if score < best_score {
                best_angle = angle;
                best_force = force;
                best_score = score;
            }
            force += 40.0;
        }
        angle += 3.0;
    }
    let center_angle = best_angle;
    let center_force = best_force;
    angle = shot[7].max(center_angle - 4.0);
    while angle <= shot[8].min(center_angle + 4.0) {
        let mut force = 300.0_f64.max(center_force - 100.0);
        while force <= shot[10].min(center_force + 100.0) {
            let score = search.score(angle, force);
            if score < best_score {
                best_angle = angle;
                best_force = force;
                best_score = score;
            }
            force += 10.0;
        }
        angle += 1.0;
    }
    Ok(serde_json::json!([best_angle, best_force, direction]))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn clips_rect_without_crossing_rows() {
        let t = Terrain {
            width: 8,
            height: 8,
            mask: (0..64).map(|i| u8::from(i == 8)).collect(),
        };
        assert!(!t.solid_rect(7, 0));
        assert!(t.solid_rect(-3, -3));
        assert!(!t.solid_rect(0, 100));
    }
    #[test]
    fn invalid_input_is_rejected_before_allocation() {
        assert!(search_shot(f64::INFINITY, 1.0, vec![], vec![]).is_err());
        assert!(search_shot(1.0, 1.0, vec![], vec![]).is_err());
    }
}

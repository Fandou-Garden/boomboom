package game

import (
	"fmt"
	"math/rand"
	"path/filepath"
	"testing"
)

// Regression for "角色飘进地形" (actors sinking into / floating off the
// terrain). Simulates real matches (player walks + fires, AI answers) on EVERY
// shipped map and asserts at every tick that each grounded actor's feet sit on
// the ground of its column:
//   - never with solid terrain in the square right above the feet,
//   - never without terrain below the feet.
//
// 判据与 tests/engine/embed.test.mjs 保持一致：不再用「脚点上方一段窗口里
// 的第一个实心像素」判下陷。炮弹挖出的地壳可以悬在头顶（角色站在炸开的
// 洞穴 / 悬垂下面），那是合法地形，不是下陷。角色若真的陷进地里，脚点
// 上一格 (x, y-1) 必然是实心的。
func TestActorsNeverEmbedInTerrainAllMaps(t *testing.T) {
	root := filepath.Join("..", "..")
	mapIDs := []string{"1156", "1001", "1002", "1003", "1008", "1014", "1035", "1038", "1157", "1190", "1192", "1049"}
	for _, id := range mapIDs {
		t.Run("map-"+id, func(t *testing.T) {
			tr, err := LoadTerrain(filepath.Join(root, "dist/data", id+".fore.map"), filepath.Join(root, "dist/assets"))
			if err != nil {
				t.Fatalf("LoadTerrain %s: %v", id, err)
			}
			m := NewMatch(tr, 42, false)
			rng := rand.New(rand.NewSource(7))
			ticks := 0
			fail := func(format string, args ...any) {
				t.Fatalf("tick=%d %s", ticks, fmt.Sprintf(format, args...))
			}
			for ticks < 9000 {
				ticks++
				// Player: random walk bursts and random shots so craters form
				// under and around the actors.
				if m.Phase == "player" {
					switch {
					case rng.Intn(60) == 0:
						m.fireLocked(0, 20+rng.Float64()*60, 300+rng.Float64()*(ForceMax-300))
					case rng.Intn(3) == 0:
						dir := 1
						if rng.Intn(2) == 0 {
							dir = -1
						}
						if !m.moveActorLocked(0, dir, MoveSpeed*0.05) {
							m.moveActorLocked(0, -dir, MoveSpeed*0.05)
						}
					}
				}
				m.Update(PhysicsDT)
				for _, a := range m.Actors {
					if !a.Alive || a.Falling || !a.Grounded {
						continue
					}
					x, y := int(a.X), int(a.Y)
					if tr.IsSolid(x, y-1) {
						fail("actor %d body inside terrain: x=%d y=%d solid above feet", a.Index, x, y)
					}
					if _, ok := tr.FindGroundY(x, y, tr.Height-1); !ok {
						fail("actor %d at x=%d y=%d has no terrain below (free fall while grounded)", a.Index, x, y)
					}
				}
				if m.Phase == "gameover" {
					break
				}
			}
			if ticks >= 9000 {
				t.Log("map", id, "hit tick cap (match kept going)")
			}
		})
	}
}

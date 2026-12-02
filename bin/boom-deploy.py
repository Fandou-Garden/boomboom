#!/usr/bin/env python3
"""把 deploy/site 覆盖发布到云端应用，确认成功后在终端输出连接。

发布走 WorkBuddy 内置的 sites MCP 工具，端点（connector-proxy）与凭据都由
WorkBuddy 桌面端提供：WorkBuddy 不启动时无法发布。代理端口随应用/会话实例
变化，缓存里的旧端口会 Connection refused —— 这里会自动扫描本机正在监听的
候选端口并 ping 验证，找到活的就刷新缓存继续发布。
"""
import json
import os
import pathlib
import re
import subprocess
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / 'deploy' / 'site'
CACHE = pathlib.Path.home() / '.workbuddy' / 'boom-sites-mcp.json'
PING_TIMEOUT = 2
NO_PROXY_HINT = (
    '发布端点与凭据都在 WorkBuddy 内：请先启动 WorkBuddy 桌面端再重试；\n'
    '如果 WorkBuddy 已在运行，请在任一 WorkBuddy 会话终端里运行一次 boom dev\n'
    '刷新发布凭据（普通终端无法自行获得凭据）。'
)


def save_cache(cfg):
    CACHE.write_text(json.dumps(cfg))
    CACHE.chmod(0o600)


def config():
    # WorkBuddy 内置终端带会话凭据；顺手刷新缓存，供普通终端使用。
    raw = os.environ.get('CODEBUDDY_MCP_CONFIG')
    if raw:
        p = json.loads(raw)['mcpServers']['connector-proxy']
        cfg = {'url': p['url'], 'headers': p['headers']}
        save_cache(cfg)
        return cfg
    if CACHE.is_file():
        return json.loads(CACHE.read_text())
    raise SystemExit('缺少 WorkBuddy 发布凭据：' + NO_PROXY_HINT)


def _post(url, headers, payload, timeout):
    body = json.dumps(payload).encode()
    req = urllib.request.Request(
        url, data=body,
        headers={'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream', **headers},
        method='POST',
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode('utf-8', 'replace')


def ping(cfg):
    """'ok'=代理可用；'auth'=端口活着但拒绝凭据；'dead'=连不上/不是这个端点。"""
    try:
        text = _post(cfg['url'], cfg['headers'], {'jsonrpc': '2.0', 'id': 1, 'method': 'ping'}, PING_TIMEOUT)
    except urllib.error.HTTPError as e:
        # 401/403 才是凭据被拒；404/406 等说明这不是当前代理端点，继续扫。
        return 'auth' if e.code in (401, 403) else 'dead'
    except (urllib.error.URLError, OSError, TimeoutError):
        return 'dead'
    return 'ok' if '"result"' in text else 'dead'


def listen_ports():
    """本机 127.0.0.1 上的监听端口，WorkBuddy/Electron 进程优先。"""
    try:
        out = subprocess.run(
            ['lsof', '-nP', '-iTCP', '-sTCP:LISTEN'],
            capture_output=True, timeout=5,
        ).stdout.decode('utf-8', 'replace')
    except Exception:
        return []
    app, other = [], []
    for line in out.splitlines()[1:]:
        parts = line.split()
        if len(parts) < 9:
            continue
        proc, addr = parts[0], parts[8]
        if '127.0.0.1' not in addr or '->' in addr:
            continue
        port = addr.rsplit(':', 1)[1]
        if not port.isdigit():
            continue
        (app if 'electron' in proc.lower() or 'workbuddy' in proc.lower() else other).append(int(port))
    return sorted(set(app)) + sorted(set(other))


def discover(cfg):
    """缓存的端口连不上时，扫描本机监听端口找活的 WorkBuddy 代理。"""
    for port in listen_ports():
        candidate = dict(cfg, url=f'http://127.0.0.1:{port}/mcp')
        state = ping(candidate)
        if state == 'ok':
            save_cache(candidate)
            print(f'发布代理已自动发现：{candidate["url"]}（缓存已刷新）')
            return candidate
    return None


def live_config():
    cfg = config()
    state = ping(cfg)
    if state == 'ok':
        return cfg
    if state == 'auth':
        raise SystemExit('发布代理拒绝当前凭据：请在 WorkBuddy 会话终端里运行一次 boom dev 刷新凭据。')
    found = discover(cfg)
    if not found:
        raise SystemExit('找不到可用的 WorkBuddy 发布代理。\n' + NO_PROXY_HINT)
    return found


def rpc(cfg, method, params):
    body = json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params}).encode()
    headers = {'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream', **cfg['headers']}
    req = urllib.request.Request(cfg['url'], data=body, headers=headers, method='POST')
    with urllib.request.urlopen(req, timeout=240) as r:
        text = r.read().decode('utf-8', 'replace')
    match = re.search(r'^data: (.+)$', text, re.M)
    if not match:
        raise RuntimeError('MCP 响应无法解析：' + text[:300])
    data = json.loads(match.group(1))
    if 'error' in data:
        raise RuntimeError(str(data['error']))
    return data['result']


def main():
    if not (SITE / 'index.html').is_file() or not (SITE / 'js' / 'main.js').is_file():
        raise SystemExit('deploy/site 不完整，拒绝发布：' + str(SITE))
    print('发布目录：' + str(SITE))
    result = rpc(live_config(), 'tools/call', {
        'name': 'workbuddy_sites_deploy',
        'arguments': {
            'action': 'deploy',
            'directory': str(SITE),
            'language': 'static',
            'domainPrefix': 'boom-boom-game',
            'userAskedToPublish': True,
        },
    })
    payload = json.loads(result['content'][0]['text'])
    if payload.get('type') != 'sites_deploy_result' or not payload.get('verified'):
        raise SystemExit('发布未确认：' + json.dumps(payload, ensure_ascii=False)[:400])
    link = payload['shareLink']
    with urllib.request.urlopen(link, timeout=15) as r:
        if '<title>' not in r.read().decode('utf-8', 'replace'):
            raise RuntimeError('线上首页内容异常')
    print('部署完成，连接：' + link)


if __name__ == '__main__':
    try:
        main()
    except urllib.error.HTTPError as e:
        if e.code == 401:
            raise SystemExit('发布凭据已失效（401）：在 WorkBuddy 会话终端里运行一次 boom dev 刷新凭据。')
        raise
    except urllib.error.URLError as e:
        reason = getattr(e, 'reason', e)
        raise SystemExit(f'发布端点连接失败（{reason}）。\n' + NO_PROXY_HINT)

#!/usr/bin/env python3
"""把 deploy/site 覆盖发布到云端应用，确认成功后在终端输出连接。"""
import json
import os
import pathlib
import re
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / 'deploy' / 'site'
CACHE = pathlib.Path.home() / '.workbuddy' / 'boom-sites-mcp.json'


def config():
    # WorkBuddy 内置终端带会话凭据；顺手刷新缓存，供普通终端使用。
    raw = os.environ.get('CODEBUDDY_MCP_CONFIG')
    if raw:
        p = json.loads(raw)['mcpServers']['connector-proxy']
        cfg = {'url': p['url'], 'headers': p['headers']}
        CACHE.write_text(json.dumps(cfg))
        CACHE.chmod(0o600)
        return cfg
    if CACHE.is_file():
        return json.loads(CACHE.read_text())
    raise SystemExit('缺少 WorkBuddy 发布凭据：请先打开 WorkBuddy 桌面端，并在会话终端里运行一次 boom dev。')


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
    result = rpc(config(), 'tools/call', {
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

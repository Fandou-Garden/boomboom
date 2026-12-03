// 静态引擎与 Node 版的浏览器推荐 Worker 共用同一份碰撞位图。
export async function loadMapBytes(mapId, signal) {
  const read = async (suffix) => {
    const url = `data/${mapId}.fore.map${suffix}?v=77`;
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response.arrayBuffer();
  };
  if (typeof DecompressionStream === 'function') {
    try {
      const packed = await read('.gz');
      const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch (error) {
      if (signal?.aborted) throw error;
      // 某些静态宿主只发布了原始位图。
    }
  }
  return new Uint8Array(await read(''));
}

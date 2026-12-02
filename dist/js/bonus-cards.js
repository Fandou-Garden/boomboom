const STORE = 'cards';
let opening;

function database() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('boomboom-100b-cards', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'battleId' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error) => {
    opening = null;
    throw error;
  });
  return opening;
}

async function updateSlot(battleId, update) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const read = store.get(battleId);
    read.onsuccess = () => {
      const next = update(read.result);
      if (next !== read.result) store.put(next);
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

async function listSlots() {
  const db = await database();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).getAll();
    request.onsuccess = () => resolve(request.result.sort((a, b) => b.openedAt - a.openedAt));
    request.onerror = () => reject(request.error);
  });
}

export function normalizeShareCode(text) {
  const code = text.toUpperCase().replace(/[\s-]/g, '');
  return /^[2-9A-HJ-NP-Z]{25}$/.test(code) ? code.match(/.{5}/g).join('-') : '';
}

async function sharedImage(file) {
  if (file.size > 2_000_000) throw new Error('请选择 2 MB 以内的分享图片');
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!signature.every((byte, i) => byte === bytes[i])) throw new Error('请选择 100B 导出的 PNG 分享图');
  return file.slice(0, file.size, 'image/png');
}

function clearPreviews(list) {
  for (const img of list.querySelectorAll('img')) URL.revokeObjectURL(img.src);
  list.replaceChildren();
}

export async function openCardBag(battleId) {
  const dialog = document.getElementById('cardBag');
  const form = dialog.querySelector('.bonus-card-import');
  const status = dialog.querySelector('[role="status"]');
  const list = dialog.querySelector('ul');
  const save = form.querySelector('button[type="submit"]');
  const paste = form.querySelector('[data-bonus-paste]');
  const frame = form.querySelector('iframe');
  const codeInput = form.elements.shareCode;
  const open = Symbol();
  dialog.cardBagOpen = open;
  form.reset();
  form.hidden = true;
  save.disabled = false;
  paste.disabled = false;
  status.textContent = '';
  dialog.onclose = () => {
    dialog.cardBagOpen = null;
    frame.removeAttribute('src');
    dialog.classList.remove('is-drawing');
    clearPreviews(list);
  };
  if (!dialog.open) dialog.showModal();

  const render = async () => {
    const slots = await listSlots();
    if (dialog.cardBagOpen !== open) return;
    const pending = slots.find((slot) => !slot.card && (!battleId || slot.battleId === battleId));
    form.hidden = !pending;
    dialog.classList.toggle('is-drawing', !!pending);
    if (pending && !frame.hasAttribute('src')) frame.src = frame.dataset.src;
    else if (!pending) frame.removeAttribute('src');
    clearPreviews(list);
    for (const { card } of slots) {
      if (!card) continue;
      const item = document.createElement('li');
      if (card.image) {
        const img = document.createElement('img');
        img.src = URL.createObjectURL(card.image);
        img.alt = '100B 卡片';
        img.loading = 'lazy';
        item.append(img);
      }
      if (card.code) {
        const code = document.createElement('code');
        code.textContent = card.code;
        item.append(code);
      }
      list.append(item);
    }
    if (!pending && !list.childElementCount) status.textContent = '还没有收藏卡片';
    const saveCard = async (read) => {
      if (!pending || save.disabled) return;
      save.disabled = true;
      paste.disabled = true;
      status.textContent = '';
      try {
        const { raw, file } = await read();
        const code = normalizeShareCode(raw);
        if (raw && !code) throw new Error('分享码格式不正确，请在 100B 复制代码后粘贴');
        if (!code && !file) throw new Error('请粘贴分享码或选择分享图片');
        const image = file ? await sharedImage(file) : null;
        await updateSlot(pending.battleId, (slot) => slot.card ? slot : { ...slot, card: { code, image } });
        if (dialog.cardBagOpen !== open) return;
        form.reset();
        status.textContent = '卡片已存入背包';
        await render();
      } catch (error) {
        if (dialog.cardBagOpen === open) status.textContent = error.message || '保存失败，请重试';
      } finally {
        if (dialog.cardBagOpen === open) {
          save.disabled = false;
          paste.disabled = false;
        }
      }
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      void saveCard(() => ({ raw: codeInput.value.trim(), file: form.elements.shareImage.files[0] }));
    };
    codeInput.onpaste = (event) => {
      const raw = (event.clipboardData?.getData('text/plain') || '').trim();
      if (!normalizeShareCode(raw)) return;
      event.preventDefault();
      void saveCard(() => ({ raw, file: form.elements.shareImage.files[0] }));
    };
    paste.onclick = () => {
      void saveCard(async () => {
        let raw;
        try { raw = (await navigator.clipboard.readText()).trim(); }
        catch {
          codeInput.focus();
          throw new Error('可在下方分享码输入框长按粘贴，粘贴后会保存');
        }
        return { raw };
      });
    };
  };

  try {
    if (battleId) await updateSlot(battleId, (slot) => slot ?? { battleId, openedAt: Date.now() });
    await render();
  } catch {
    if (dialog.cardBagOpen === open) status.textContent = '背包暂时无法读取，请重试';
  }
}

export function enableBonusDraw(button, battleId) {
  if (!button || !battleId || !button.hidden) return;
  button.hidden = false;
  button.onclick = () => { void openCardBag(battleId); };
}

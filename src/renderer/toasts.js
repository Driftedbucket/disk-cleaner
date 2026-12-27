// Short messages in the corner. One that lists failures stays until it is closed.
window.toast = function toast({ title, text, reasons = [], bad = false, action = null }) {
  const { el, button, calm } = window.dom;
  const box = el('div', bad ? 'toast bad' : 'toast');
  box.append(el('strong', '', title));
  if (text) box.append(el('p', '', text));
  for (const { reason, names } of reasons) {
    box.append(el('p', 'reason', reason));
    const list = el('ul');
    for (const name of names.slice(0, 5)) list.append(el('li', '', name));
    if (names.length > 5) list.append(el('li', '', `and ${names.length - 5} more`));
    box.append(list);
  }

  let timer;
  const close = () => {
    clearTimeout(timer);
    if (calm.matches || document.hidden) return box.remove();
    box.animate({ opacity: [1, 0], translate: ['0 0', '0 10px'] }, { duration: 180, easing: 'ease-in', fill: 'forwards' })
      .finished.then(() => box.remove());
  };
  const stays = reasons.length > 0;
  const wait = () => {
    clearTimeout(timer);
    if (!stays && !box.matches(':hover, :focus-within')) timer = setTimeout(close, bad ? 9000 : action ? 8000 : 5000);
  };
  const buttons = el('div', 'toast-buttons');
  if (action) buttons.append(button('toast-btn', action.label, () => { close(); action.run(); }));
  if (stays || bad) buttons.append(button('toast-btn', 'Close', close));
  if (buttons.childElementCount) box.append(buttons);
  box.addEventListener('mouseenter', () => clearTimeout(timer));
  box.addEventListener('focusin', () => clearTimeout(timer));
  box.addEventListener('mouseleave', wait);
  box.addEventListener('focusout', () => setTimeout(wait));

  const stack = document.getElementById('toasts');
  stack.append(box);
  while (stack.children.length > 3) stack.firstElementChild.remove();
  if (!calm.matches) box.animate({ opacity: [0, 1], translate: ['0 18px', '0 0'] }, { duration: 260, easing: 'cubic-bezier(.2, .9, .3, 1)' });
  wait();
};

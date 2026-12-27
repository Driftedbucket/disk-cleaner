// Small helpers every part of the window builds its elements with.
(function () {
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text; // names of files are never read as markup
    return node;
  }

  // Writing the same text again would still cost a layout.
  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  function button(className, text, onClick) {
    const node = el('button', className, text);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
  }

  const ICONS = {
    folder: 'M2 4.5h4.2l1.6 1.8H14v6.7H2z',
    hide: 'M2 8s2.3-3.8 6-3.8S14 8 14 8s-2.3 3.8-6 3.8S2 8 2 8zM8 6.4a1.6 1.6 0 1 0 0 3.200 1.600 1.600 0 0 0 0-3.200M3 13.500 13 2.500',
    download: 'M8 2.500v7M4.900 6.700 8 9.800l3.100-3.100M3 13h10',
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    return svg;
  }

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  window.dom = { el, setText, button, icon, calm };
})();

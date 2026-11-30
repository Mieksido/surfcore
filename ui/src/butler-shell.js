function ButlerPopup({children, closeButton, panelRef, showArt = true, portrait = BUTLER_ART.modal, className = '', ...panelProps}) {
  return h('section', {...panelProps, ref:panelRef, className:('sc-maid-popup ' + className).trim()},
    showArt && h('img', {src:portrait, alt:'', draggable:false}),
    h('div', {className:'sc-maid-popup-content'}, children), closeButton);
}
// The panel is centered when it fits and scrollable when it does not. Anchor
// the book to the portion visible inside its scrollport, excluding scrollbars.
function ButlerPanelAnchor({frameRef, children}) {
  const anchorRef = useRef(null);
  React.useLayoutEffect(() => {
    const frame = frameRef.current;
    const viewport = frame.parentElement;
    const anchor = anchorRef.current;
    function align() {
      const bounds = viewport.getBoundingClientRect();
      const page = frame.getBoundingClientRect();
      const left = Math.max(0, page.left - bounds.left);
      const top = Math.max(0, page.top - bounds.top);
      const right = Math.min(viewport.clientWidth, page.right - bounds.left);
      const bottom = Math.min(viewport.clientHeight, page.bottom - bounds.top);
      Object.assign(anchor.style, {left:`${left}px`, top:`${top}px`,
        width:`${Math.max(0,right-left)}px`, height:`${Math.max(0,bottom-top)}px`});
    }
    align();
    const observer = new ResizeObserver(align);
    observer.observe(viewport);
    observer.observe(frame);
    viewport.addEventListener('scroll', align, {passive:true});
    return () => {observer.disconnect(); viewport.removeEventListener('scroll', align);};
  }, [frameRef]);
  return h('div', {ref:anchorRef, className:'sc-paper-anchor'}, children);
}
const ButlerShell = (() => {
/* __OCTIVIA_BOOK__ */
return OctiviaBook;
})();

function ButlerPopup({children, closeButton, panelRef, showArt = true, portrait = BUTLER_ART.modal, className = '', ...panelProps}) {
  return h('section', {...panelProps, ref:panelRef, className:('sc-maid-popup ' + className).trim()},
    showArt && h('img', {src:portrait, alt:'', draggable:false}),
    h('div', {className:'sc-maid-popup-content'}, children), closeButton);
}
// Keep the interactive overlays aligned with the centered 4:3 frame.
function ButlerPanelAnchor({frameRef, children}) {
  const anchorRef = useRef(null);
  React.useLayoutEffect(() => {
    const frame = frameRef.current;
    const viewport = frame.parentElement;
    const anchor = anchorRef.current;
    function align() {
      const bounds = viewport.getBoundingClientRect();
      const page = frame.getBoundingClientRect();
      Object.assign(anchor.style, {left:`${page.left - bounds.left}px`, top:`${page.top - bounds.top}px`,
        width:`${page.width}px`, height:`${page.height}px`});
    }
    align();
    const observer = new ResizeObserver(align);
    observer.observe(viewport);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [frameRef]);
  return h('div', {ref:anchorRef, className:'sc-paper-anchor'}, children);
}
const ButlerShell = (() => {
/* __OCTIVIA_BOOK__ */
return OctiviaBook;
})();

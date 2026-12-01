import {readFile} from 'node:fs/promises';

export const paperPrefix = '/surfcore-ui/octivia-paper/';
const artwork = new Set([
  "av/a01.png",
  "av/a02.png",
  "av/a03.png",
  "av/a04.png",
  "av/a05.png",
  "av/a06.png",
  "av/a07.png",
  "av/a08.png",
  "av/a09.png",
  "av/a_head.png",
  "av/m1.png",
  "av/m3.png",
  "book_empty.png",
  "char_card.png",
  "community-pad.png",
  "duties-right-page.png",
  "layer_overview_clean.png",
  "logo.webp",
  "note_l.png",
  "note_r.png",
  "notice-pad.png",
  "octopus_hd.png",
  "paperclip.png",
  "sheet_l_flat.png",
  "sheet_r_flat.png",
  "sheets.png",
  "usage-right-page.png"
]);
export async function servePaperArt(req,res) {
  const url = new URL(req.url,'http://127.0.0.1');
  const name = url.pathname.slice(paperPrefix.length);
  if (!['GET','HEAD'].includes(req.method)) {res.writeHead(405,{Allow:'GET, HEAD'});res.end();return;}
  if (!url.pathname.startsWith(paperPrefix) || !artwork.has(name)) {res.writeHead(404);res.end();return;}
  try {
    const data=await readFile(new URL('../ui/art/octivia-paper/'+name,import.meta.url));
    res.writeHead(200,{'Content-Type':name.endsWith('.png')?'image/png':'image/webp','Content-Length':data.length,'Cache-Control':'private, max-age=3600','X-Content-Type-Options':'nosniff'});
    res.end(req.method==='HEAD'?undefined:data);
  } catch {res.writeHead(404);res.end();}
}

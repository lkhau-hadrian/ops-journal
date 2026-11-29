// What the Docs tab puts around a section's page in its sandboxed iframe (#108). The frame has
// scripts but no same-origin, and the CSP below lets it load nothing but fonts and images: it
// can't call the app's API, read its storage or post a form. The helper script talks to the
// reader only through postMessage: the page's height, a link that goes to another section, and
// in edit mode its edited HTML.
// The height is where the page's content ends (the html box, or the lowest thing in body), never
// scrollHeight: that is at least the frame's own height, so a short page could never shrink.
// Nothing is reported until the page and its fonts have loaded: until then the reader keeps the
// section at its last known height, so it doesn't shrink and grow again while it loads. A page's
// lazy pictures are loaded with it, for the same reason: its height is known once, not as he scrolls.
// It carries the ink kit (gh#190, lib/ink-blocks.ts): loaded, and 120 ms after a resize, the page says where its blocks are;
// it answers "words" (under a stroke) and "rects" (where marks' words are now). Each call is caught: the height never stops.

import { fingerprint, refind } from "../../../src/lib/ink-anchor.ts";
import { inkKit } from "../../../src/lib/ink-blocks.ts";

export const FRAME_CSP = [
  "default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com data:", "img-src data: blob: https:", "media-src data: https:",
  "connect-src 'none'", "form-action 'none'", "frame-src 'none'", "base-uri 'none'",
].join("; ");

/** The kit's own source, made in the page: see ink-blocks.ts for why it is self-contained. */
const KIT = `(${inkKit.toString()})(${fingerprint.toString()},${refind.toString()})`;

const helper = (sid: string, n: number) => `<style data-mc-doc>html,body{min-height:0!important;height:auto!important;overflow:hidden!important}
.mast h1,.mast .eyebrow,.mast .in::before{display:none!important}.mast .in{padding-top:26px!important}
[contenteditable=true]{outline:2px dashed #3159de;outline-offset:6px}</style>
<script data-mc-doc>(function(){var sid=${JSON.stringify(sid)},last=0,ok=false,post=function(m){m.mc=1;m.sid=sid;parent.postMessage(m,"*")};
var K=null,bt=0,lastB="";try{K=${KIT}}catch(x){}
function bl(){if(!K)return;clearTimeout(bt);bt=setTimeout(function(){if(!ok||!document.body)return;try{var l=K.blocks(document.body,2000),s=innerWidth+" "+JSON.stringify(l);if(s===lastB)return;lastB=s;post({t:"blocks",w:innerWidth,n:${n},list:l})}catch(x){}},120)}
function go(){ok=true;h();bl()}
function h(){var d=document.documentElement,b=document.body;if(!b||!ok)return;var low=0,k=b.children,i,r,c=getComputedStyle(b);
for(i=0;i<k.length;i++){r=k[i].getBoundingClientRect();if(r.height&&r.bottom>low)low=r.bottom}
low+=scrollY+(parseFloat(c.paddingBottom)||0)+(parseFloat(c.borderBottomWidth)||0)+(parseFloat(c.marginBottom)||0);
var n=Math.ceil(Math.max(low,document.compatMode==="CSS1Compat"?d.getBoundingClientRect().height:0));if(n>0&&Math.abs(n-last)>1){last=n;post({t:"h",h:n,n:${n},w:innerWidth})}}
addEventListener("DOMContentLoaded",function(){document.querySelectorAll('img[loading="lazy"]').forEach(function(i){i.setAttribute("data-mc-lazy","");i.loading="eager"})});
addEventListener("load",function(){var f=document.fonts&&document.fonts.ready;if(f)f.then(go,go);else go();setTimeout(go,4000);document.querySelectorAll("details").forEach(function(x){x.addEventListener("toggle",h)});});
if(window.ResizeObserver){new ResizeObserver(function(){h();bl()}).observe(document.documentElement)}setInterval(h,1500);
document.addEventListener("click",function(e){var a=e.target.closest&&e.target.closest("a[href]");if(!a)return;var u=a.getAttribute("href");if(u&&u.indexOf("#s=")===0){e.preventDefault();post({t:"goto",id:u.slice(3)});return}
if(u&&u.indexOf("#doc=")===0){e.preventDefault();post({t:"open",doc:u.slice(5)});return}
if(u&&u.charAt(0)==="#"){e.preventDefault();var t=document.getElementById(u.slice(1));if(t)post({t:"jump",y:t.getBoundingClientRect().top+scrollY});}},true);
addEventListener("message",function(e){var m=e.data||{};if(e.source!==parent||!m.mc)return;
if(m.t==="words"&&K){var o=null;try{o=K.words(document.body,{x1:+m.x1,x2:+m.x2,y:+m.y,under:!!m.under})}catch(x){}o=o||{};o.t="words";o.id=String(m.id||"");post(o)}
if(m.t==="rects"&&K&&Array.isArray(m.list)){var rs=[];try{rs=K.rects(document.body,m.list.slice(0,500))}catch(x){}post({t:"rects",list:rs})}
if(m.t==="edit"){document.body.contentEditable=m.on?"true":"false";if(m.on)document.body.focus();else document.body.removeAttribute("contenteditable");}
if(m.t==="get"){document.body.removeAttribute("contenteditable");var c=document.documentElement.cloneNode(true);c.querySelectorAll("[data-mc-doc]").forEach(function(x){x.remove()});c.querySelectorAll("[data-mc-lazy]").forEach(function(x){x.removeAttribute("data-mc-lazy");x.setAttribute("loading","lazy")});
var dt=document.doctype?"<!DOCTYPE "+document.doctype.name+">\\n":"";post({t:"html",html:dt+c.outerHTML})}});})();</script>`;

/** A section's page (its version `n`) with the helper added at the end of its head (or its top, if it has none), and links opening outside. */
export function withHelper(html: string, sid: string, n = 0): string {
  const add = `<base data-mc-doc target="_blank">${helper(sid, n)}`;
  // As functions, so a "$" in the helper's code is never read as a replacement pattern.
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, () => `${add}</head>`);
  if (/<body[^>]*>/i.test(html)) return html.replace(/<body[^>]*>/i, (m) => `${m}${add}`);
  return add + html;
}

/**
 * A page shown from srcdoc, before it's in a doc (gh#217: Report on…, the doc panel's Add, a
 * meeting's End): FRAME_CSP as a meta right after its doctype, so the policy holds before anything
 * in the page can run or load. A meta only adds a policy to the ones already there: the page's own
 * meta or the app's headers can't loosen it.
 */
export function withCspMeta(html: string): string {
  const meta = `<meta data-mc-doc http-equiv="Content-Security-Policy" content="${FRAME_CSP}">`;
  return html.replace(/^(\s*<!doctype[^>]*>)?/i, (m) => `${m}${meta}`);
}

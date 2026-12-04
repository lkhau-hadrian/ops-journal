// What the Docs tab puts around a section's page in its sandboxed iframe (#108). The frame has
// scripts but no same-origin, and the CSP below lets it load nothing but fonts and images: it
// can't call the app's API, read its storage or post a form. The helper script talks to the
// reader only through postMessage: the page's height, a link that goes to another section, in
// edit mode its edited HTML, and for Read aloud its readable blocks and the one being read lit up.
// The height is where the page's content ends (the html box, or the lowest thing in body), never
// scrollHeight: that is at least the frame's own height, so a short page could never shrink.
// Nothing is reported until the page and its fonts have loaded: until then the reader keeps the
// section at its last known height, so it doesn't shrink and grow again while it loads. A page's
// lazy pictures are loaded with it, for the same reason: its height is known once, not as he scrolls.

export const FRAME_CSP = [
  "default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com data:", "img-src data: blob: https:", "media-src data: https:",
  "connect-src 'none'", "form-action 'none'", "frame-src 'none'", "base-uri 'none'",
].join("; ");

const helper = (sid: string, n: number) => `<style data-mc-doc>html,body{min-height:0!important;height:auto!important;overflow:hidden!important}
.mast h1,.mast .eyebrow,.mast .in::before{display:none!important}.mast .in{padding-top:26px!important}
[contenteditable=true]{outline:2px dashed #3159de;outline-offset:6px}</style>
<script data-mc-doc>(function(){var sid=${JSON.stringify(sid)},last=0,ok=false,post=function(m){m.mc=1;m.sid=sid;parent.postMessage(m,"*")};
function go(){ok=true;h()}
function h(){var d=document.documentElement,b=document.body;if(!b||!ok)return;var low=0,k=b.children,i,r,c=getComputedStyle(b);
for(i=0;i<k.length;i++){r=k[i].getBoundingClientRect();if(r.height&&r.bottom>low)low=r.bottom}
low+=scrollY+(parseFloat(c.paddingBottom)||0)+(parseFloat(c.borderBottomWidth)||0)+(parseFloat(c.marginBottom)||0);
var n=Math.ceil(Math.max(low,document.compatMode==="CSS1Compat"?d.getBoundingClientRect().height:0));if(n>0&&Math.abs(n-last)>1){last=n;post({t:"h",h:n,n:${n},w:innerWidth})}}
addEventListener("DOMContentLoaded",function(){document.querySelectorAll('img[loading="lazy"]').forEach(function(i){i.setAttribute("data-mc-lazy","");i.loading="eager"})});
addEventListener("load",function(){var f=document.fonts&&document.fonts.ready;if(f)f.then(go,go);else go();setTimeout(go,4000);document.querySelectorAll("details").forEach(function(x){x.addEventListener("toggle",h)});});
if(window.ResizeObserver){new ResizeObserver(h).observe(document.documentElement)}setInterval(h,1500);
document.addEventListener("click",function(e){var a=e.target.closest&&e.target.closest("a[href]");if(!a)return;var u=a.getAttribute("href");if(u&&u.indexOf("#s=")===0){e.preventDefault();post({t:"goto",id:u.slice(3)});return}
if(u&&u.indexOf("#doc=")===0){e.preventDefault();post({t:"open",doc:u.slice(5)});return}
if(u&&u.charAt(0)==="#"){e.preventDefault();var t=document.getElementById(u.slice(1));if(t)post({t:"jump",y:t.getBoundingClientRect().top+scrollY});}},true);
var said=[],lit=null,was="";
function own(x){var c=x.cloneNode(true);c.querySelectorAll("svg,pre,img,figure,script,style,noscript,ul,ol,table,[aria-hidden=true],[data-mc-doc]").forEach(function(y){y.remove()});return (c.textContent||"").replace(/\\s+/g," ").trim()}
function readable(){said=[];var out=[],q=document.body.querySelectorAll("h1,h2,h3,h4,h5,h6,p,li,blockquote,dt,dd,tr,div");
for(var i=0;i<q.length;i++){var x=q[i],t="",g=x.tagName;
if(x.closest("svg,pre,figure,script,style,noscript,nav,[aria-hidden=true],[data-mc-doc],.mast .eyebrow"))continue;
if(!x.getClientRects().length||getComputedStyle(x).visibility==="hidden")continue;
if(g==="TR"){if(x.closest("thead")||!x.querySelector("td"))continue;var cs=[];x.querySelectorAll("th,td").forEach(function(c){var v=own(c);if(v)cs.push(v)});t=cs.join(", ")}
else{if(x.closest("tr"))continue;if((g==="LI"||g==="BLOCKQUOTE"||g==="DD")&&x.querySelector("p"))continue;
if(g==="DIV"){var d=false;for(var k=0;k<x.childNodes.length;k++){var n=x.childNodes[k];if(n.nodeType===3&&/[A-Za-z0-9]/.test(n.nodeValue)){d=true;break}}if(!d||x.querySelector("p,li,h1,h2,h3,h4,h5,h6,tr,div"))continue}
t=own(x)}
if(t){said.push(x);out.push(t)}}
return out}
function unlit(){if(lit){lit.style.cssText=was;lit=null}}
addEventListener("message",function(e){var m=e.data||{};if(e.source!==parent||!m.mc)return;
if(m.t==="read?")post({t:"read",blocks:readable()});
if(m.t==="say"){unlit();var x=said[m.i];if(x){lit=x;was=x.style.cssText;x.style.setProperty("background","rgba(243,160,0,.16)","important");x.style.setProperty("box-shadow","-6px 0 0 rgba(243,160,0,.16),-9px 0 0 #f3a000","important");
var r=x.getBoundingClientRect();post({t:"said",i:m.i,top:r.top+scrollY,h:r.height,of:last||document.documentElement.getBoundingClientRect().height})}}
if(m.t==="edit"){document.body.contentEditable=m.on?"true":"false";if(m.on)document.body.focus();else document.body.removeAttribute("contenteditable");}
if(m.t==="get"){unlit();document.body.removeAttribute("contenteditable");var c=document.documentElement.cloneNode(true);c.querySelectorAll("[data-mc-doc]").forEach(function(x){x.remove()});c.querySelectorAll("[data-mc-lazy]").forEach(function(x){x.removeAttribute("data-mc-lazy");x.setAttribute("loading","lazy")});
var dt=document.doctype?"<!DOCTYPE "+document.doctype.name+">\\n":"";post({t:"html",html:dt+c.outerHTML})}});})();</script>`;

/** A section's page (its version `n`) with the helper added at the end of its head (or its top, if it has none), and links opening outside. */
export function withHelper(html: string, sid: string, n = 0): string {
  const add = `<base data-mc-doc target="_blank">${helper(sid, n)}`;
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${add}</head>`);
  if (/<body[^>]*>/i.test(html)) return html.replace(/<body[^>]*>/i, (m) => `${m}${add}`);
  return add + html;
}

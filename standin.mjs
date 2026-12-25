// YouTube turns GitHub's machines away, so its player cannot be tested here.
// This stands in for it, on this Mac only: the same small script interface, a
// frame from the same address, a moving picture and one of our own test songs.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";

const NAMES = ["www.youtube.com", "www.youtube-nocookie.com"];
const sh = (c) => execFileSync("bash", ["-c", c], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

export const api = `(function(){
function Player(el, o){ var me=this; if(typeof el==="string") el=document.getElementById(el);
  var f=document.createElement("iframe"); f.id=el.id; f.allow="autoplay; encrypted-media"; f.width=o.width||640; f.height=o.height||360;
  f.src=(o.host||"https://www.youtube.com")+"/embed/"+o.videoId+"?origin="+encodeURIComponent((o.playerVars||{}).origin||"")+"&start="+((o.playerVars||{}).start||0); el.replaceWith(f);
  me.i={t:0,s:-1,r:1,d:0}; var ev=o.events||{};
  window.addEventListener("message",function(m){ if(m.source!==f.contentWindow) return; var x=m.data; var was=me.i; if(x.i){me.i=x.i;me.at=Date.now()}
    if(x.k==="ready"&&ev.onReady) ev.onReady({target:me}); if(x.i&&x.i.s!==was.s&&ev.onStateChange) ev.onStateChange({target:me,data:x.i.s}); if(x.i&&x.i.r!==was.r&&ev.onPlaybackRateChange) ev.onPlaybackRateChange({target:me,data:x.i.r}); });
  me.tell=function(k,v){ f.contentWindow.postMessage({k:k,v:v},"*"); }; me.f=f; }
Player.prototype={ destroy:function(){this.f.remove()}, playVideo:function(){this.tell("play")}, pauseVideo:function(){this.tell("pause")}, seekTo:function(t){this.tell("seek",t)}, setPlaybackRate:function(r){this.tell("rate",r)},
  /* like the real one: between its frame's messages the clock runs on by itself */ getCurrentTime:function(){return this.i.s===1?Math.min(this.i.d||1e9,this.i.t+(Date.now()-this.at)/1000*this.i.r):this.i.t}, getPlayerState:function(){return this.i.s}, getPlaybackRate:function(){return this.i.r}, getDuration:function(){return this.i.d}, getIframe:function(){return this.f} };
window.YT={Player:Player,PlayerState:{ENDED:0,PLAYING:1,PAUSED:2,BUFFERING:3,CUED:5}}; setTimeout(function(){window.onYouTubeIframeAPIReady&&window.onYouTubeIframeAPIReady()},0); })();`;

export const frame = `<!doctype html><meta name="viewport" content="width=device-width"><style>html,body{margin:0;height:100%;background:#234}canvas{width:100%;height:100%;display:block}</style><canvas id="c" width="640" height="360"></canvas><audio id="a" src="/standin-song" preload="auto" playsinline></audio><script>
var a=document.getElementById("a"),g=document.getElementById("c").getContext("2d"),s=5,said="";
function i(){return{t:a.currentTime,s:s,r:a.playbackRate,d:a.duration||0}} function up(k){parent.postMessage({k:k||"at",i:i()},"*")}
function log(m){fetch("/standin-log",{method:"POST",body:m}).catch(function(){})}
a.onplaying=function(){s=1;up();log("playing "+a.currentTime.toFixed(2))};a.onpause=function(){if(!a.ended){s=2;up();log("paused "+a.currentTime.toFixed(2))}};a.onended=function(){s=0;up();log("ended")};a.onwaiting=function(){s=3;up()};a.onerror=function(){log("audio error "+(a.error&&a.error.code))};
onmessage=function(m){var x=m.data;log("asked "+x.k+" "+(x.v===undefined?"":x.v));if(x.k==="play")a.play().catch(function(e){log("play refused "+e.name)});if(x.k==="pause")a.pause();if(x.k==="seek")a.currentTime=x.v;if(x.k==="rate"){a.preservesPitch=true;a.playbackRate=x.v;up()}};
var start=+(new URLSearchParams(location.search).get("start")||0);a.onloadedmetadata=function(){if(start)a.currentTime=start;up("ready");log("ready "+a.duration.toFixed(2))};
setInterval(up,250);var sec=-1;setInterval(function(){if(s===1&&Math.floor(a.currentTime)!==sec){sec=Math.floor(a.currentTime);log("at "+a.currentTime.toFixed(2))}},50);(function draw(){var t=a.currentTime;g.fillStyle="hsl("+(t*40%360)+",60%,40%)";g.fillRect(0,0,640,360);g.fillStyle="#fff";for(var k=0;k<8;k++)g.fillRect(((t*90+k*100)%800)-60,60+k*30,60,24);g.font="48px sans-serif";g.fillText("stand-in "+t.toFixed(1),190,60);requestAnimationFrame(draw)})();
</script>`;

/** Starts it, and points YouTube's two names at this Mac and the simulator's trust at it. */
export async function standIn({ udid, song, title, by, sound }) {
  const dir = "work/standin", log = [], t0 = Date.now(); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/leaf.ext`, `subjectAltName=${NAMES.map((n) => `DNS:${n}`).join(",")}\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n`);
  fs.writeFileSync(`${dir}/ca.cnf`, "[req]\ndistinguished_name=dn\nx509_extensions=ca\nprompt=no\n[dn]\nCN=Walkthrough stand-in\n[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n");
  sh(`cd ${dir} && openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 30 -config ca.cnf -keyout ca.key -out ca.pem 2>/dev/null && openssl req -newkey rsa:2048 -nodes -sha256 -subj "/CN=${NAMES[0]}" -keyout leaf.key -out leaf.csr 2>/dev/null && openssl x509 -req -in leaf.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 30 -sha256 -extfile leaf.ext -out leaf.pem 2>/dev/null`);
  execFileSync("xcrun", ["simctl", "keychain", udid, "add-root-cert", `${dir}/ca.pem`]);
  const server = https.createServer({ key: fs.readFileSync(`${dir}/leaf.key`), cert: fs.readFileSync(`${dir}/leaf.pem`) }, (q, r) => {
    const u = new URL(q.url, `https://${q.headers.host}`), send = (type, body, code = 200) => { r.writeHead(code, { "content-type": type, "cache-control": "no-store" }); r.end(body); };
    if (u.pathname === "/standin-log") { let b = ""; q.on("data", (x) => (b += x)); q.on("end", () => { if (/^playing 0\.\d/.test(b)) sound?.(true); else if (/^(paused|ended)/.test(b)) sound?.(false); log.push(`${((Date.now() - t0) / 1000).toFixed(1)} ${b}`); send("text/plain", ""); }); return; }
    log.push(`${((Date.now() - t0) / 1000).toFixed(1)} ${q.method} ${u.host}${u.pathname} referer ${q.headers.referer ?? "none"}`);
    if (u.pathname === "/iframe_api") return send("text/javascript", api);
    if (u.pathname.startsWith("/embed/")) return send("text/html", frame);
    // The same song on a bare page, for the simulator's own Safari: a tap anywhere plays it.
    if (u.pathname === "/bare") return send("text/html", `<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0;height:100vh;background:#357" onclick="var a=document.getElementById('a');a.play().then(function(){document.body.style.background='#4a4';fetch('/standin-log',{method:'POST',body:'bare page plays'})},function(e){fetch('/standin-log',{method:'POST',body:'bare page refused '+e.name})})"><audio id="a" src="/standin-song" preload="auto" playsinline></audio>`);
    if (u.pathname === "/oembed") return send("application/json", JSON.stringify({ title, author_name: by }));
    if (u.pathname === "/standin-song") {
      const all = fs.statSync(song).size, m = /bytes=(\d+)-(\d*)/.exec(q.headers.range ?? ""), a = m ? +m[1] : 0, b = m && m[2] ? Math.min(+m[2], all - 1) : all - 1;
      r.writeHead(m ? 206 : 200, { "content-type": "audio/mp4", "accept-ranges": "bytes", "content-length": b - a + 1, ...(m ? { "content-range": `bytes ${a}-${b}/${all}` } : {}) });
      return fs.createReadStream(song, { start: a, end: b }).pipe(r);
    }
    send("text/plain", "", 404);
  });
  await new Promise((ok, no) => { server.once("error", no); server.listen(443, "::", ok); });
  sh(`sudo cp /etc/hosts ${dir}/hosts.before && printf '${NAMES.map((n) => `127.0.0.1 ${n}\\n::1 ${n}\\n`).join("")}' | sudo tee -a /etc/hosts > /dev/null && sudo dscacheutil -flushcache && sudo killall -HUP mDNSResponder`);
  return { log, mark: (x) => log.push(`${((Date.now() - t0) / 1000).toFixed(1)} ${x}`), stop() { sh(`sudo cp ${dir}/hosts.before /etc/hosts && sudo dscacheutil -flushcache && sudo killall -HUP mDNSResponder`); server.closeAllConnections?.(); server.close(); } };
}

/** The control: YouTube's real player on a bare page of ours, in the simulator's own Safari. */
export async function realPlayerInSafari({ udid, id, wait = 25000 }) {
  const said = [];
  const page = `<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0"><div id="v"></div><script>function say(m){fetch("/said",{method:"POST",body:m})}var p;function onYouTubeIframeAPIReady(){p=new YT.Player("v",{width:"100%",height:"300",videoId:"${id}",playerVars:{playsinline:1,mute:1,origin:location.origin},events:{onReady:function(){say("ready");p.playVideo();setInterval(function(){say("at "+p.getCurrentTime()+" state "+p.getPlayerState())},3000)},onError:function(e){say("error "+e.data)}}})}</script><script src="https://www.youtube.com/iframe_api"></script>`;
  const server = http.createServer((q, r) => { if (q.method === "POST") { let b = ""; q.on("data", (x) => (b += x)); q.on("end", () => { said.push(b); r.end(); }); } else { r.writeHead(200, { "content-type": "text/html" }); r.end(page); } });
  await new Promise((ok) => server.listen(8137, "127.0.0.1", ok));
  execFileSync("xcrun", ["simctl", "openurl", udid, "http://localhost:8137/"]);
  const end = Date.now() + wait;
  while (Date.now() < end && !said.some((x) => /^error/.test(x))) await new Promise((r) => setTimeout(r, 500));
  await new Promise((r) => setTimeout(r, 1500));
  return { said, played: said.some((x) => /^at ([1-9]|0\.[5-9])/.test(x)), close: () => server.close() };
}

'use strict';
// Internet mode is on only when FOSEJ_PUBLIC_ORIGINS is set (cloud server behind Caddy). Local use stays 127.0.0.1-only.
function publicConfig(env=process.env){
 const origins=String(env.FOSEJ_PUBLIC_ORIGINS||'').split(',').map(s=>s.trim()).filter(Boolean).map(o=>{
  const u=new URL(o);if(u.protocol!=='https:'||(u.pathname!=='/'&&u.pathname!=='')||u.search||u.hash||u.username||u.password)throw Error('FOSEJ_PUBLIC_ORIGINS에는 https://도메인 형식만 넣어 주세요: '+o);return u.origin;});
 return {enabled:origins.length>0,origins,hosts:origins.map(o=>new URL(o).host),adsense:env.FOSEJ_ADSENSE==='1'};
}
// Behind Caddy the TCP peer is 127.0.0.1; the client is the last X-Forwarded-For entry, which Caddy appends.
function clientIP(req,cfg){const peer=req.socket?.remoteAddress||'';
 if(cfg.enabled&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(peer)){const xf=String(req.headers['x-forwarded-for']||'').split(',').map(s=>s.trim()).filter(Boolean);if(xf.length)return xf.at(-1);}
 return peer;}
const ADSENSE_CSP={script:'https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com https://*.gstatic.com https://*.adtrafficquality.google',
 frame:'https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com https://*.adtrafficquality.google',
 connect:'https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com https://*.adtrafficquality.google'};
function csp(cfg){if(!cfg.adsense)return "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
 return `default-src 'self'; script-src 'self' ${ADSENSE_CSP.script}; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' ${ADSENSE_CSP.connect}; frame-src ${ADSENSE_CSP.frame}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`;}
module.exports={publicConfig,clientIP,csp};

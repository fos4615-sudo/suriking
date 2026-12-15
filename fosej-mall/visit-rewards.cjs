'use strict';
const crypto=require('node:crypto');
const dayKey=date=>new Date(date.getTime()+9*3600000).toISOString().slice(0,10);
function targetKey(value){const u=new URL(value);u.hash='';const host=u.hostname.toLowerCase().replace(/^www\./,'');let identity;
 if(host==='coupang.com'&&/\/vp\/products\/\d+/.test(u.pathname))identity='coupang:'+u.pathname.match(/\/vp\/products\/(\d+)/)[1];
 else if(host==='11st.co.kr'&&/\/products\/\d+/.test(u.pathname))identity='11st:'+u.pathname.match(/\/products\/(\d+)/)[1];
 else if(['smartstore.naver.com','brand.naver.com'].includes(host)&&/\/products\/\d+/.test(u.pathname))identity='naver:'+u.pathname.match(/\/products\/(\d+)/)[1];
 else{for(const key of [...u.searchParams.keys()])if(/^(utm_|ref$|source$|campaign$|fbclid$|gclid$)/i.test(key))u.searchParams.delete(key);u.searchParams.sort();identity=host+u.pathname.replace(/\/$/,'')+u.search;}
 return crypto.createHash('sha256').update(identity).digest('hex');
}
module.exports={dayKey,targetKey};

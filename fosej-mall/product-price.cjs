'use strict';
function priceFromHTML(html){
 const meta={};for(const tag of html.match(/<meta\b[^>]*>/gi)||[]){const a={};for(const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))a[m[1].toLowerCase()]=m[2]??m[3]??m[4];meta[(a.property||a.name||'').toLowerCase()]=a.content;}
 let value=meta['product:price:amount']||meta['og:price:amount'],currency=meta['product:price:currency']||meta['og:price:currency'];
 if(!value||!currency){for(const match of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){try{const root=JSON.parse(match[1]),nodes=Array.isArray(root)?root:root['@graph']||[root];for(const node of nodes){if(!node||![].concat(node['@type']||[]).includes('Product'))continue;const offers=Array.isArray(node.offers)?node.offers:[node.offers];if(offers.length===1&&offers[0]?.price!==undefined){value=offers[0].price;currency=offers[0].priceCurrency;break;}}if(value!==undefined&&currency)break;}catch{}}}
 const raw=String(value??'').trim();if(String(currency||'').toUpperCase()!=='KRW'||!/^\d+(?:\.0+)?$|^\d{1,3}(?:,\d{3})+(?:\.0+)?$/.test(raw))return null;const amount=Number(raw.replaceAll(',',''));return Number.isSafeInteger(amount)&&amount>=0&&amount<=1000000000000?amount:null;
}
module.exports={priceFromHTML};

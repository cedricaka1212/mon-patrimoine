const UA={'User-Agent':'Mozilla/5.0 (patrimoine-perso)'};
for(const u of ['https://www.brvm.org/fr/cours-actions/0','https://www.brvm.org/fr/bulletins-officiels-de-la-cote']){
 const r=await fetch(u,{headers:UA});console.log('=====',u,r.status,'date',r.headers.get('date'),'lm',r.headers.get('last-modified'),'age',r.headers.get('age'),'cache',r.headers.get('x-drupal-cache'));
 const h=await r.text();const t=h.replace(/<script[\s\S]*?<\/script>/gi,' ').replace(/<style[\s\S]*?<\/style>/gi,' ').replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/\s+/g,' ');
 for(const m of t.matchAll(/mise à jour|séance du|\d{1,2} (janvier|décembre|dec)[^ ]*|\b\d{1,2}[:h]\d{2}\b|ouvert|ferm[ée]/gi))console.log(m.index,JSON.stringify(t.slice(Math.max(0,m.index-70),m.index+110)));
 for(const s of ['TTLS','BOAS','BOAM','NSBC','BBGC','SNTS','CORIS'])for(const m of [...t.matchAll(new RegExp(s,'g'))].slice(0,3))console.log(s,JSON.stringify(t.slice(m.index-5,m.index+110)));
 console.log([...h.matchAll(/boc_\d{8}[^"]*pdf/g)].slice(0,6).map(m=>m[0]).join(' '));
}

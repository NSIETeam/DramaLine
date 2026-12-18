import {syncForecasts} from './forecast.mjs';
import {openStore} from './storage.mjs';
import {refresh,prefetchEpisodes} from './source.mjs';
const s=openStore();
const timeout=setTimeout(()=>{console.error(new Date().toISOString(),'collection timed out');process.exit(1)},180000);
try {
 const result=await refresh(s);
 const prefetched=await prefetchEpisodes(s,30);
 console.log(JSON.stringify({at:result.at,days:result.days,rows:result.rows.filter(r=>r.onChart).length,samplesToday:result.samplesToday,watchCount:result.watches.length,prefetched,warning:result.warning}));
} catch(err){console.error(new Date().toISOString(),'collection failed',String(err.code||err.name));process.exitCode=1}
finally {
 syncForecasts(s);
 const {record}=await import('./novelHeat.mjs');
 for(const {id} of s.all('fanqie'))try{await record(s,id)}catch{console.error(new Date().toISOString(),'novel metric unavailable')}
 clearTimeout(timeout);s.db.close()
}

import {getBook} from './fanqie.mjs';
import {day} from './radar.mjs';
export async function record(s,id,loader=getBook){
 if(!/^\d{8,22}$/.test(id)||(!s.get('fanqie',id)&&s.all('fanqie').length>=20))throw Error('书号错误或超过上限');
 const book=await loader(id),at=new Date().toISOString();
 const history=s.get('fanqie',id)?.history||[];
 if(book.value!==null){history.push({at,date:day(at),heat:book.value});s.put('bookPoint',`${id}:${at}`,history.at(-1))}
 const item={...book,at,history:history.slice(-480)};s.put('fanqie',id,item);return item;
}

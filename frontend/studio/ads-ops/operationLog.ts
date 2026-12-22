import {current} from '../../session'
export function operations(){return current()?.db.cards.flatMap(c=>c.history.map(h=>({actor:h.actorId,action:h.what,time:h.when,title:c.title,card:c.id})))??[]}

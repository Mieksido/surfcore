// A declared recurring window uses the host's timezone, including seasonal offset changes.
const weekdays = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const clocks = new Map();
function localMinute(at, zone) {
  if (!clocks.has(zone)) clocks.set(zone,new Intl.DateTimeFormat('en-GB',{timeZone:zone,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}));
  const fields = Object.fromEntries(clocks.get(zone).formatToParts(at).map(p=>[p.type,p.value]));
  return {day:weekdays.indexOf(fields.weekday)+1,minute:Number(fields.hour)*60+Number(fields.minute)};
}
export function inNexusPlanWindow(at, w, zone) {
  if (!w) return true;
  const t=localMinute(at,zone);
  return t.day===w.day && t.minute>=w.from && t.minute<w.until;
}
export function firstWindow(at,w,zone) {
  if (!w) return at;
  if (![w.day,w.from,w.until].every(Number.isInteger) || w.day<1 || w.day>7 || w.from<0 || w.from>=w.until || w.until>1440) throw Error('invalid weekly window');
  if(inNexusPlanWindow(at,w,zone)) return at;
  // A local wall-clock time can be skipped on the spring transition.
  for(let t=at-at%60000+60000;t<=at+15*86400000;t+=60000) if(inNexusPlanWindow(t,w,zone)) return t;
  throw Error('weekly window not found');
}

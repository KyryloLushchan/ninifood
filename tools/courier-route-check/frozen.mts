import { syncFrozen } from '../../supabase/functions/_shared/dates.ts';
const t=(iso:string)=>new Date(iso);
// Дананг = UTC+7
const c=[['2026-12-05',t('2026-12-05T08:59:00Z'),false],['2026-12-05',t('2026-12-05T09:00:00Z'),true],['2026-12-05',t('2026-12-05T16:58:00Z'),true],['2026-12-04',t('2026-12-05T01:00:00Z'),true],['2026-12-06',t('2026-12-05T10:00:00Z'),false],['2026-12-05',t('2026-12-04T17:00:00Z'),false]] as const;
let bad=0; for(const [d,n,e] of c){const r=syncFrozen(d,n); if(r!==e){bad++;console.log('FAIL',d,n.toISOString(),r)}}
console.log(bad?'FAILED':'ok '+c.length);

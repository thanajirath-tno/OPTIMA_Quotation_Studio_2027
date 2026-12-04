export const STORAGE_LIMITS={bytes:32*1024*1024,records:100000,backupRecords:100000};
export function storageHealth(counts:Record<string,number>,payloadBytes:number){
 const records=Object.values(counts).reduce((sum,n)=>sum+n,0),ratio=Math.max(payloadBytes/STORAGE_LIMITS.bytes,records/STORAGE_LIMITS.records);
 return {counts,payloadBytes,records,limits:STORAGE_LIMITS,level:ratio>=.85?'critical':ratio>=.7?'warning':'normal',percent:Math.round(ratio*100)};
}

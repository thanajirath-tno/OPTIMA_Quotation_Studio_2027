/** Presentation only. Missing values retain the original document signature size. */
export const SIGNATURE_SCALE_MIN=50;
export const SIGNATURE_SCALE_MAX=300;
export const SIGNATURE_SCALE_DEFAULT=100;
export function signatureScale(value:unknown):number {
  return typeof value==='number'&&Number.isFinite(value)
    ? Math.min(SIGNATURE_SCALE_MAX,Math.max(SIGNATURE_SCALE_MIN,Math.round(value)))
    : SIGNATURE_SCALE_DEFAULT;
}
export function validSignatureScale(value:unknown):value is number {
  return typeof value==='number'&&Number.isInteger(value)&&value>=SIGNATURE_SCALE_MIN&&value<=SIGNATURE_SCALE_MAX;
}
export function signatureImageSize(value:unknown){
  const scale=signatureScale(value)/100;
  return {height:38*scale,maxWidth:`min(100%, ${140*scale}px)`};
}

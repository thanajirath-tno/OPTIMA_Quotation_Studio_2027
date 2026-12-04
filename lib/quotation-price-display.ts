import {calculateLineAmount,calculateLineGross,roundMoney,type PricingItem} from './pricing';

export type PricePair={full:number;net:number;discounted:boolean};
const pair=(full:number,net:number):PricePair=>({full,net,discounted:roundMoney(full)>roundMoney(net)});
// Presentation only: use the document's existing calculation version and exact
// net target. Do not allocate the separate document discount back onto lines.
export function quotationPricePairs(item:PricingItem,calculationVersion=2){
  return {
    unit:(item.mode??'QUANTITY')==='QUANTITY'?pair(Number(item.unitPrice)||0,calculateLineAmount({...item,qty:1},calculationVersion)):null,
    amount:pair(calculateLineGross(item,calculationVersion),calculateLineAmount(item,calculationVersion)),
  };
}

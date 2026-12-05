// 精确分数：接受 "1/4"、"0.25"、".5"、"1" 等写法，所有乘除取整用整数运算避免浮点误差
function gcd(a,b){ return b===0 ? Math.abs(a) : gcd(b,a%b); }
function reduce(n,d){
  if (d===0) throw new Error('分数分母不能为零');
  if (d<0){ n=-n; d=-d; }
  const g=gcd(Math.abs(n),d)||1;
  return {n:n/g,d:d/g};
}
export function parseFraction(text){
  if (typeof text!=='string') throw new Error('衰减限须填写分数或小数');
  const s=text.trim();
  const frac=s.match(/^([+-]?\d+)\s*\/\s*([+-]?\d+)$/);
  if (frac) return reduce(Number(frac[1]),Number(frac[2]));
  const dec=s.match(/^([+-]?)(?:(\d+)(?:\.(\d+))?|\.(\d+))$/);
  if (!dec) throw new Error(`无法识别的数值：${text}`);
  const sign=dec[1]==='-'?-1:1;
  const whole=dec[2]??'0';
  const fracDigits=dec[3]??dec[4]??'';
  const n=sign*Number(whole+fracDigits);
  const d=10**fracDigits.length;
  return reduce(n,d);
}
export function compareFraction(a,b){ return Math.sign(a.n*b.d-b.n*a.d); }
export function fractionText(f){ return `${f.n}/${f.d}`; }
// floor(level * f)，level 与分子分母均为安全整数
export function floorMul(level,f){ return Math.floor(level*f.n/f.d); }
export function floorDiv(n,d){ return Math.floor(n/d); }
export function ceilDiv(n,d){ return -Math.floor(-n/d); }
export const EIGHTH={n:1,d:8};
export const SEVEN_EIGHTHS={n:7,d:8};

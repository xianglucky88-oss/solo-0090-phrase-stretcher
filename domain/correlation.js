export function similarity(channels, reference, start, count, sampleStep) {
  let dot=0, aa=0, bb=0;
  for (const signal of channels) {
    for (let i=0;i<count;i+=sampleStep) {
      const a=signal[reference+i], b=signal[start+i];
      dot+=a*b;
      aa+=a*a;
      bb+=b*b;
    }
  }
  return aa>1e-10 && bb>1e-10 ? dot/Math.sqrt(aa*bb) : null;
}

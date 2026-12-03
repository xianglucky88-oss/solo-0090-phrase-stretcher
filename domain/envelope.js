export function envelope(signal,columns) {
  return Array.from({length:columns},(_,column)=>{
    const from=Math.floor(column*signal.length/columns);
    const end=Math.max(from+1,Math.floor((column+1)*signal.length/columns));
    let low=0,high=0;
    for (let i=from;i<end;i++) { low=Math.min(low,signal[i]); high=Math.max(high,signal[i]); }
    return [low,high];
  });
}

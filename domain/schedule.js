export function makeSchedule({length,target,window,hop}) {
  const lastOut=target-window;
  const lastIn=length-window;
  const positions=[0];
  for (let output=hop;output<lastOut;output+=hop) positions.push(output);
  if (lastOut>0) positions.push(lastOut);
  return positions.map((output,i)=>({ output, nominal:lastOut ? Math.round(output*lastIn/lastOut):0, fixed:i===0||i===positions.length-1 }));
}

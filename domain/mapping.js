export function mapping(output,nominal,start,score,window) { return {output,nominal,start,score,window}; }
export function grainsAt(grains,frame) { return grains.filter(g=>g.output<=frame && frame<g.output+g.window); }

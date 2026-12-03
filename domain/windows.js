export function windowWeights(size) {
  return Float64Array.from({length:size},(_,i)=>Math.sin(Math.PI*(i+.5)/size)**2);
}
export function overlapSize(previousOutput, output, size) { return size-(output-previousOutput); }

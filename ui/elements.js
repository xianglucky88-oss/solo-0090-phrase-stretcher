export const ui=Object.fromEntries([...document.querySelectorAll('[id]')].map(node=>[node.id,node]));

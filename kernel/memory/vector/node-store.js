import {withExpiry} from './node-tags.js';

// Mutate existing row objects in place so concurrent ordinary index builds keep their references.
export function createNodeStore(store) {
  let canRead;
  function transact(save, work) {
    const undo = [];
    try {
      work(undo);
      if (undo.length && !save()) throw Error('节点记忆保存失败');
    } catch (error) {
      for (const restore of undo.reverse()) restore();
      throw error;
    }
  }
  return {
    attach(read) { canRead=read; return () => { if (canRead===read) canRead=undefined; }; },
    reader() { return canRead?.() || (()=>false); },
    visible(row) { return canRead?.()(row) === true; },
    sync(candidates, save, origin, covers = () => true) {
      const rows=store.entries();
      const byId=new Map(rows.map(r=>[r.id,r]));
      const seen=new Set();
      transact(save,undo=>{
        for (const next of candidates) {
          seen.add(next.id);
          const row=byId.get(next.id);
          if (row && !row.nodeMemory) throw Error('节点记忆编号与原件冲突');
          if (!row) {
            rows.push(next); byId.set(next.id,next); undo.push(()=>rows.pop());
          } else {
            const {nodeMemory,tags}=row;
            const {category,expired}=next.nodeMemory;
            const categoryChanged=category && (nodeMemory.category!==category || !tags.includes(category));
            const expiryChanged=nodeMemory.expired!==expired;
            if (!categoryChanged && !expiryChanged) continue;
            undo.push(()=>Object.assign(row,{nodeMemory,tags}));
            const classified=categoryChanged && !tags.includes(category) ? [...tags,category] : tags;
            row.tags=expiryChanged ? withExpiry(classified,expired) : classified;
            row.nodeMemory=next.nodeMemory;
          }
        }
        for (const row of rows) {
          if (row.nodeMemory?.origin!==origin || !row.nodeMemory || seen.has(row.id) || row.nodeMemory.expired || !covers(row.nodeMemory)) continue;
          const {nodeMemory,tags}=row;
          undo.push(()=>Object.assign(row,{nodeMemory,tags}));
          Object.assign(row,{nodeMemory:{...nodeMemory,expired:true},tags:withExpiry(tags,true)});
        }
      });
    },
    index(batch, vectors, space, save) {
      const rows=store.entries();
      transact(save,undo=>{
        batch.forEach((row,i)=>{
          const index=rows.indexOf(row);
          if (index<0 || !row.nodeMemory) throw Error('节点记忆已变化');
          const previous=Object.fromEntries(['vectors','vector'].filter(k=>Object.hasOwn(row,k)).map(k=>[k,row[k]]));
          undo.push(()=>{delete row.vectors; delete row.vector; Object.assign(row,previous);});
          if (!store.applyVector(index,vectors[i],{space})) throw Error('节点记忆向量无效或维度不同');
        });
      });
    },
  };
}

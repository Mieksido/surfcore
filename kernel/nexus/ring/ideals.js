export const idealKinds=['理想个人状态','理想环境状态'];
export function idealRows(thoughts=[]) {
  const entries=new Map();
  for (const {basis,recordedAt,state:judgment,training} of thoughts) {
    const state = training?.['ideal-training'] ?? judgment;
    for (const kind of idealKinds) {
      const action=state?.[kind+'处置'];
      if (action==='新增') {
        const id=`${basis}/${kind}`;
        entries.set(id,{编号:id,依据:basis,记录时间:recordedAt,类别:kind,向往:state[kind],条目状态:'正在实现',愿望归属:state.愿望归属,改变对象:state.期望改变的对象,补充依据:[],依据编号:state.依据编号,依据原文:state.愿望依据原文});
      } else if (action==='沿用') {
        const prior=entries.get(state[kind+'编号']);
        if (prior?.条目状态==='正在实现') prior.补充依据.push({记录时间:recordedAt,触发:basis,依据编号:state.依据编号,依据原文:state.愿望依据原文,理由:state[kind+'理由']});
      } else if (['完成','放弃','失败'].includes(action)) {
        const prior=entries.get(state[kind+'编号']);
        if (prior?.条目状态==='正在实现') Object.assign(prior,{条目状态:action,结束时间:recordedAt,结束依据:basis,结束资料编号:state.依据编号,结束资料原文:state.愿望依据原文,结束理由:state[kind+'理由']});
      }
    }
  }
  return [...entries.values()];
}

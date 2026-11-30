/** 管理面错误解释；只解释已得到的预检结论，不决定冲突或执行优先级。 */
const explanations={
 'target.mismatch':['补丁对应的模块版本不匹配','停用这个补丁，使用对应版本或让作者更新'],
 'authors.conflict':['作者声明这几个补丁不能同时使用','停用其中一个，或使用作者提供的兼容版本'],
 'capability.reference':['反射弧引用的能力与模块登记不符','保留原补丁，按原模块清单引用完整能力声明。新增能力或调整等级请在模块页管理。'],
 'capability.protected':['补丁修改了当前范围不允许改变的能力','由作者修正能力清单；不能绕过一级或二级闸门'],
 'path.alias':['文件名存在大小写或字符冲突','由作者统一文件名后重新导入'],
 'file.precondition':['这个排列无法接上补丁要求的代码版本','按提示调整上下顺序；没有顺序提示时请作者提供兼容版本'],
 'file.ordered':['多个补丁覆盖同一个文件','当前顺序可构建；上方补丁最后覆盖，核对是否符合你的意图'],
 'path.file-directory':['同一路径被同时当作文件和文件夹','由作者修正冲突路径'],
 'entry.removed':['补丁删除了模块启动入口','由作者保留有效入口后重新导入'],
 'manifest.invalid':['合并后的能力清单不符合契约','减少冲突组合，或由作者修正能力清单'],
 'capability.ordered':['多个反射弧共同判断这项能力','按从上到下顺序，第一条匹配的反射弧决定结果']
};
export function explainReflexConflicts(report){
 if(!report||!Array.isArray(report.issues)||!Array.isArray(report.rows))return report;
 const byId=new Map(report.rows.map(r=>[r.id,r]));
 return {...report,issues:report.issues.map(issue=>{
  const [message,hint]=explanations[issue.code]??['检测到需要核对的问题','查看涉及对象并重新检查，不要把未知问题当作通过'];
  return {...issue,message,hint,participants:(issue.mods??[]).map(id=>({id,title:byId.get(id)?.title??id,digest:byId.get(id)?.digest??null})),
   blocksBuild:issue.severity==='red'||issue.blocksBuild===true};
 })};
}

import { useEffect, useState } from 'react';
import { X, Sparkles, FileText, ScanSearch, MessagesSquare, Copy, Check, Loader2, RefreshCw } from 'lucide-react';
import { api } from '../api';
import { Button, Field, Input, Select, Textarea, useToast } from '../ui';

type Mode = 'jd' | 'screen' | 'interview';

export default function AiAssistant({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const [mode, setMode] = useState<Mode>('jd');
  const [apps, setApps] = useState<any[]>([]);
  const [appLoading, setAppLoading] = useState(false);
  const [appId, setAppId] = useState('');
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  // JD
  const [title, setTitle] = useState('');
  const [orgName, setOrgName] = useState('');
  const [resp, setResp] = useState('');
  const [reqs, setReqs] = useState('');
  const [tone, setTone] = useState('professional');
  const [jdResult, setJdResult] = useState<any>(null);
  // screen / interview
  const [focus, setFocus] = useState('');
  const [screen, setScreen] = useState<any>(null);
  const [questions, setQuestions] = useState<any>(null);

  useEffect(() => {
    if (!open) return;
    setAppLoading(true);
    api('/api/applications', { query: { pageSize: 200 } })
      .then((r) => setApps(r.items || []))
      .catch(() => setApps([]))
      .finally(() => setAppLoading(false));
  }, [open]);

  useEffect(() => {
    setScreen(null); setQuestions(null);
  }, [appId]);

  if (!open) return null;

  async function runJd() {
    if (!title.trim()) { toast.error('请先填写职位名称'); return; }
    setLoading(true); setJdResult(null);
    try {
      const r = await api('/api/ai/job-description', { method: 'POST', body: { title: title.trim(), org_name: orgName.trim() || undefined, responsibilities: resp.trim() || undefined, requirements: reqs.trim() || undefined, tone } });
      setJdResult(r);
    } catch (e: any) { toast.error(e?.message || '生成失败'); } finally { setLoading(false); }
  }
  async function runScreen() {
    if (!appId) { toast.error('请选择一位候选人申请'); return; }
    setLoading(true); setScreen(null);
    try {
      setScreen(await api('/api/ai/resume-screen', { method: 'POST', body: { application_id: appId } }));
    } catch (e: any) { toast.error(e?.message || '分析失败'); } finally { setLoading(false); }
  }
  async function runInterview() {
    if (!appId) { toast.error('请选择一位候选人申请'); return; }
    setLoading(true); setQuestions(null);
    try {
      setQuestions(await api('/api/ai/interview-questions', { method: 'POST', body: { application_id: appId, focus: focus.trim() || undefined } }));
    } catch (e: any) { toast.error(e?.message || '生成失败'); } finally { setLoading(false); }
  }

  function copyText(text: string) {
    navigator.clipboard?.writeText(text).then(() => { setCopied(true); toast.success('已复制到剪贴板'); setTimeout(() => setCopied(false), 1800); }).catch(() => toast.error('复制失败'));
  }

  const appSelect = (
    <Field label="选择候选人申请" required hint={appLoading ? '加载中…' : '仅分析已有候选人档案与申请，不会编造经历'}>
      <Select value={appId} onChange={(e) => setAppId(e.target.value)}>
        <option value="">{appLoading ? '加载中…' : '请选择候选人'}</option>
        {apps.map((a) => <option key={a.id} value={a.id}>{a.candidate_name} · {a.requisition_title}（{a.req_no}）</option>)}
      </Select>
    </Field>
  );

  const scoreClass = screen ? (screen.score >= 75 ? 'score-good' : screen.score >= 55 ? 'score-mid' : 'score-bad') : '';

  return (
    <aside className="ai-panel">
      <div className="ai-head">
        <div>
          <h3><Sparkles size={17} /> AI 招聘助手</h3>
          <p>本地规则引擎 local-rules-v1 · 结果仅供参考</p>
        </div>
        <button className="icon-btn" style={{ color: 'white' }} onClick={onClose} title="关闭"><X size={18} /></button>
      </div>
      <div style={{ display: 'flex', gap: 6, padding: '10px 14px 0', background: 'white', borderBottom: '1px solid var(--line)', paddingBottom: 10 }}>
        {([['jd', '生成 JD', <FileText size={14} key="i" />], ['screen', '简历匹配', <ScanSearch size={14} key="i" />], ['interview', '面试题', <MessagesSquare size={14} key="i" />]] as Array<[Mode, string, any]>).map(([k, label, icon]) => (
          <button key={k} className={`btn btn-sm ${mode === k ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setMode(k)}>{icon}{label}</button>
        ))}
      </div>
      <div className="ai-body">
        {mode === 'jd' && (
          <>
            <div className="ai-result">
              <h4><FileText size={15} /> 职位描述生成</h4>
              <div className="form-grid">
                <Field label="职位名称" required><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="如：高级前端开发工程师" /></Field>
                <Field label="所属部门"><Input value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="如：平台研发部" /></Field>
                <Field label="语气风格" className="col-span-full"><Select value={tone} onChange={(e) => setTone(e.target.value)}><option value="professional">专业严谨</option><option value="friendly">亲和有温度</option><option value="concise">简洁精炼</option></Select></Field>
                <Field label="核心职责（可选）" className="col-span-full"><Textarea value={resp} onChange={(e) => setResp(e.target.value)} placeholder="每行一条，留空则由助手根据职位名称生成" style={{ minHeight: 66 }} /></Field>
                <Field label="任职要求（可选）" className="col-span-full"><Textarea value={reqs} onChange={(e) => setReqs(e.target.value)} placeholder="每行一条" style={{ minHeight: 66 }} /></Field>
              </div>
              <div className="mt-12"><Button variant="primary" icon={<Sparkles size={15} />} loading={loading} onClick={runJd}>生成职位描述</Button></div>
            </div>
            {loading && <div className="ai-loading"><Loader2 size={15} className="spin" /> 正在组织措辞与要点…</div>}
            {jdResult && (
              <>
                <div className="ai-result">
                  <div className="row-between"><h4>岗位职责</h4><Button size="sm" variant="ghost" icon={copied ? <Check size={14} /> : <Copy size={14} />} onClick={() => copyText(`【${title}】\n\n岗位职责：\n${jdResult.job_description}\n\n任职要求：\n${jdResult.requirements}`)}>复制全文</Button></div>
                  <div className="pre">{jdResult.job_description}</div>
                  <h4 style={{ marginTop: 14 }}>任职要求</h4>
                  <div className="pre">{jdResult.requirements}</div>
                </div>
                <div className="note-box">{jdResult.note}</div>
              </>
            )}
          </>
        )}
        {mode === 'screen' && (
          <>
            <div className="ai-result">
              <h4><ScanSearch size={15} /> 简历与岗位匹配分析</h4>
              {appSelect}
              <div className="mt-12"><Button variant="primary" icon={<Sparkles size={15} />} loading={loading} onClick={runScreen}>开始分析</Button></div>
            </div>
            {loading && <div className="ai-loading"><Loader2 size={15} className="spin" /> 正在比对候选人画像与岗位要求…</div>}
            {screen && (
              <>
                <div className="ai-result">
                  <div className="row gap-16">
                    <div className={`score-ring ${scoreClass}`}>{screen.score}</div>
                    <div className="grow">
                      <div className="row"><b style={{ fontSize: 15 }}>{screen.recommendation_label}</b><span className="badge badge-gray">匹配度 {screen.score}/100</span></div>
                      <div className="text-sm muted mt-4">{screen.summary}</div>
                    </div>
                  </div>
                </div>
                {screen.matched?.length > 0 && <div className="ai-result"><h4 className="text-green">✓ 匹配要点</h4><ul>{screen.matched.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></div>}
                {screen.gaps?.length > 0 && <div className="ai-result"><h4 className="text-amber">! 待确认 / 差距</h4><ul>{screen.gaps.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></div>}
                {screen.extra?.length > 0 && <div className="ai-result"><h4>+ 加分项</h4><ul>{screen.extra.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></div>}
                <div className="note-box purple text-sm">{screen.note}</div>
              </>
            )}
          </>
        )}
        {mode === 'interview' && (
          <>
            <div className="ai-result">
              <h4><MessagesSquare size={15} /> 面试问题生成</h4>
              {appSelect}
              <Field label="考察重点（可选）" className="mt-12"><Input value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="如：系统设计、团队协作、项目管理" /></Field>
              <div className="mt-12"><Button variant="primary" icon={<Sparkles size={15} />} loading={loading} onClick={runInterview}>生成面试问题</Button></div>
            </div>
            {loading && <div className="ai-loading"><Loader2 size={15} className="spin" /> 正在设计结构化面试问题…</div>}
            {questions && (
              <>
                {questions.questions?.map((q: any, i: number) => (
                  <div className="ai-result" key={i}>
                    <div className="row-between"><h4>{i + 1}. {q.question}</h4></div>
                    <div className="row gap-6 mt-4"><span className="tag tag-skill">{q.category}</span></div>
                    <div className="text-sm muted mt-8">考察意图：{q.intent}</div>
                  </div>
                ))}
                <div className="note-box purple text-sm">{questions.note}</div>
              </>
            )}
          </>
        )}
      </div>
      <div className="ai-foot">
        <button className="ai-chip" onClick={() => { setMode('jd'); }}>写一份 JD</button>
        <button className="ai-chip" onClick={() => { setMode('screen'); }}>评估简历匹配度</button>
        <button className="ai-chip" onClick={() => { setMode('interview'); }}>准备面试题</button>
        <button className="ai-chip" title="重置当前结果" onClick={() => { setJdResult(null); setScreen(null); setQuestions(null); }}><RefreshCw size={11} style={{ verticalAlign: -1 }} /> 清空结果</button>
      </div>
    </aside>
  );
}

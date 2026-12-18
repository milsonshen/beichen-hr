import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Download, FileText, Trash2, Upload, Wand2 } from 'lucide-react';
import { api, downloadFile, fmtDateTime, fmtFileSize } from '../api';
import { Badge, Button, EmptyState, Modal, Spinner, useToast } from '../ui';

export interface AttachmentItem {
  id: string;
  candidate_id: string;
  kind: 'resume' | 'portfolio' | 'other';
  file_name: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  parsed_summary: string | null;
  created_at: string;
}

/** 与后端 server/src/lib/uploads.ts 保持一致 */
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const ALLOWED_ATTACHMENT_EXTENSIONS = ['.pdf', '.doc', '.docx', '.txt', '.md', '.png', '.jpg', '.jpeg'];
export const PARSEABLE_ATTACHMENT_EXTENSIONS = ['.txt', '.md', '.json'];

const KIND_LABEL: Record<string, string> = { resume: '简历', portfolio: '作品集', other: '其它' };
const KIND_TONE: Record<string, 'blue' | 'purple' | 'gray'> = { resume: 'blue', portfolio: 'purple', other: 'gray' };

export function attachmentExtension(fileName: string): string {
  const name = String(fileName || '');
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot).toLowerCase() : '';
}

/** 前端预校验：返回错误文案，通过则返回 null */
export function validateAttachmentFile(file: File): string | null {
  if (file.size > MAX_ATTACHMENT_BYTES) return '附件大小不能超过 5MB';
  const ext = attachmentExtension(file.name);
  if (!ALLOWED_ATTACHMENT_EXTENSIONS.includes(ext)) return `不支持该附件格式：${ext || '未知格式'}`;
  return null;
}

/** 读取文件为纯 base64（去掉 data URL 前缀） */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('文件读取失败，请重试'));
    reader.onload = () => {
      const raw = String(reader.result || '');
      const idx = raw.indexOf(',');
      resolve(idx >= 0 ? raw.slice(idx + 1) : raw);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * 候选人简历附件区块：上传 / 下载 / 解析 / 删除。
 * 自包含组件，父组件只需给出候选人 id（可选候选人名与变更回调）。
 */
export default function CandidateAttachments({
  candidateId,
  candidateName,
  onChanged,
}: {
  candidateId: string;
  candidateName?: string;
  onChanged?: () => void;
}) {
  const toast = useToast();
  const [items, setItems] = useState<AttachmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<AttachmentItem | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!candidateId) return;
    setLoading(true);
    try {
      const r = await api<{ items: AttachmentItem[] }>(`/api/candidates/${candidateId}/attachments`);
      setItems(r.items || []);
    } catch (e: any) {
      toast.error(e?.message || '附件列表加载失败');
    } finally {
      setLoading(false);
    }
  }, [candidateId, toast]);

  useEffect(() => { load(); }, [load]);

  async function onPick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ''; // 允许再次选择同一个文件
    if (!file) return;
    const invalid = validateAttachmentFile(file);
    if (invalid) { toast.error(invalid); return; }
    setUploading(true);
    try {
      const data_base64 = await fileToBase64(file);
      await api(`/api/candidates/${candidateId}/attachments`, {
        method: 'POST',
        body: { file_name: file.name, mime_type: file.type || undefined, data_base64, kind: 'resume' },
      });
      toast.success('附件已上传');
      await load();
      onChanged?.();
    } catch (e: any) {
      toast.error(e?.status === 413 ? '附件大小不能超过 5MB' : (e?.message || '附件上传失败'));
    } finally {
      setUploading(false);
    }
  }

  async function onDownload(item: AttachmentItem) {
    try {
      await downloadFile(`/api/attachments/${item.id}/download`, item.file_name);
    } catch (e: any) {
      toast.error(e?.message || '附件下载失败');
    }
  }

  async function onParse(item: AttachmentItem) {
    setBusyId(item.id);
    try {
      await api(`/api/candidates/${candidateId}/attachments/${item.id}/parse`, { method: 'POST' });
      toast.success('解析完成，已回填简历摘要与技能');
      await load();
      onChanged?.();
    } catch (e: any) {
      toast.error(e?.message || '解析失败');
    } finally {
      setBusyId(null);
    }
  }

  async function onDelete() {
    if (!confirmDel) return;
    const item = confirmDel;
    setConfirmDel(null);
    setBusyId(item.id);
    try {
      await api(`/api/attachments/${item.id}`, { method: 'DELETE' });
      toast.success('附件已删除');
      await load();
      onChanged?.();
    } catch (e: any) {
      toast.error(e?.message || '删除失败');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <div className="row-between wrap gap-4" style={{ marginBottom: 12 }}>
        <div className="row gap-4 wrap">
          <Button size="sm" variant="secondary" icon={<Upload size={14} />} loading={uploading} onClick={() => fileRef.current?.click()}>
            上传附件
          </Button>
          <span className="text-xs muted">支持 PDF / Word / TXT / Markdown / 图片，单个文件不超过 5MB</span>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept={ALLOWED_ATTACHMENT_EXTENSIONS.join(',')}
          style={{ display: 'none' }}
          onChange={onPick}
        />
      </div>

      {loading ? (
        <Spinner label="正在加载附件…" />
      ) : items.length === 0 ? (
        <EmptyState
          title="暂无简历附件"
          desc="上传 PDF、Word 或文本简历后，可一键解析邮箱、电话、工作年限与技能关键词，自动回填候选人档案。"
          icon={<FileText size={26} />}
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {items.map((it) => {
            const ext = attachmentExtension(it.file_name);
            const parseable = PARSEABLE_ATTACHMENT_EXTENSIONS.includes(ext);
            return (
              <div
                key={it.id}
                style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '12px 14px' }}
              >
                <div className="row-between wrap gap-4">
                  <div className="row gap-4" style={{ alignItems: 'flex-start', minWidth: 0 }}>
                    <FileText size={17} className="muted" style={{ marginTop: 3, flexShrink: 0 }} />
                    <div style={{ minWidth: 0 }}>
                      <div className="row gap-4 wrap" style={{ alignItems: 'center' }}>
                        <span className="strong" style={{ wordBreak: 'break-all' }}>{it.file_name}</span>
                        <Badge tone={KIND_TONE[it.kind] || 'gray'}>{KIND_LABEL[it.kind] || '附件'}</Badge>
                        {ext && <span className="tag">{ext}</span>}
                        {it.parsed_summary ? <Badge tone="green">已解析</Badge> : null}
                      </div>
                      <div className="text-xs muted" style={{ marginTop: 4 }}>
                        {fmtFileSize(it.size_bytes)} · 上传于 {fmtDateTime(it.created_at)}
                      </div>
                    </div>
                  </div>
                  <div className="row gap-4">
                    <Button size="sm" variant="ghost" icon={<Download size={14} />} onClick={() => onDownload(it)}>下载</Button>
                    {parseable && (
                      <Button size="sm" variant="ghost" icon={<Wand2 size={14} />} loading={busyId === it.id} onClick={() => onParse(it)}>
                        解析
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => setConfirmDel(it)}>删除</Button>
                  </div>
                </div>
                {it.parsed_summary && (
                  <div className="note-box" style={{ marginTop: 10 }}>{it.parsed_summary}</div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <Modal
        open={!!confirmDel}
        onClose={() => setConfirmDel(null)}
        title="删除附件"
        width={440}
        footer={<><Button onClick={() => setConfirmDel(null)}>取消</Button><Button variant="danger" onClick={onDelete}>确认删除</Button></>}
      >
        <p style={{ margin: 0, lineHeight: 1.7, color: 'var(--ink-2)' }}>
          确定删除候选人{candidateName ? `「${candidateName}」` : ''}的附件「{confirmDel?.file_name}」吗？删除后文件不可恢复。
        </p>
      </Modal>
    </div>
  );
}

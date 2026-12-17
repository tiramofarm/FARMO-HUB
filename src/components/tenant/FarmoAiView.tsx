import React, { useState } from 'react';
import { motion } from 'motion/react';
import { doc, increment, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Bot, RefreshCw, Send, ShieldAlert } from 'lucide-react';
import { auth, db } from '../../firebase';
import { getTransitionForMode } from '../../config/motion';
import { useMotionSettings } from '../../context/MotionContext';
import type { Tenant, TenantRole } from '../../types/farmo';
import { PanelCard } from '../ui/Primitives';
import { MotionButton } from '../motion/MotionPrimitives';
import { FarmoAiWaveform, type FarmoAiStatus } from '../motion/FarmoAiWaveform';

interface Props {
  tenant: Tenant;
  role: TenantRole;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

type AiMode =
  | 'financial_analyst'
  | 'production_analyst'
  | 'investor_analyst'
  | 'business_advisor'
  | 'report_generator'
  | 'anomaly_detector';

interface AiMessage {
  id: string;
  sender: 'user' | 'assistant';
  mode: string;
  text: string;
  timestamp: string;
}

const MODE_PRESETS: Array<{ id: AiMode; label: string; samplePrompt: string }> = [
  {
    id: 'financial_analyst',
    label: 'Financial Analyst',
    samplePrompt: 'Analisis laba bersih, kenaikan OPEX, Cost per KG, BEP, dan kesehatan arus kas tenant saat ini.',
  },
  {
    id: 'production_analyst',
    label: 'Production Analyst',
    samplePrompt: 'Evaluasi produktivitas kumbung, performa batch baglog, dan estimasi panen 30 hari ke depan.',
  },
  {
    id: 'investor_analyst',
    label: 'Investor Analyst',
    samplePrompt: 'Ringkas estimasi profit sharing, ROI investor, dan dampak persentase laba ditahan.',
  },
  {
    id: 'business_advisor',
    label: 'Business Advisor',
    samplePrompt: 'Berikan 3 prioritas perbaikan efisiensi biaya, margin keuntungan, dan mitigasi risiko operasional.',
  },
  {
    id: 'report_generator',
    label: 'AI Report Generator',
    samplePrompt: 'Susun ringkasan eksekutif manajemen periode berjalan mencakup keuangan, produksi, dan persediaan.',
  },
  {
    id: 'anomaly_detector',
    label: 'Anomaly Detection',
    samplePrompt: 'Deteksi anomali: lonjakan OPEX, penurunan panen/kualitas, stok kritis, atau risiko kekurangan kas.',
  },
];

export function FarmoAiView({ tenant, role, onNotify }: Props) {
  const { effectiveMode, haptic } = useMotionSettings();
  const [mode, setMode] = useState<AiMode>('financial_analyst');
  const [prompt, setPrompt] = useState(MODE_PRESETS[0].samplePrompt);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [justCompleted, setJustCompleted] = useState(false);

  const aiStatus: FarmoAiStatus = loading
    ? mode === 'financial_analyst' || mode === 'investor_analyst'
      ? 'analyzing_finance'
      : mode === 'production_analyst'
        ? 'analyzing_production'
        : mode === 'report_generator'
          ? 'generating_report'
          : 'processing'
    : justCompleted
      ? 'completed'
      : 'idle';

  const handleAnalyze = async (resetSession = false) => {
    if (!prompt.trim()) return;
    const token = await auth.currentUser?.getIdToken();
    if (!token) {
      onNotify('Sesi login tidak ditemukan.', 'error');
      return;
    }

    const userMsg: AiMessage = {
      id: `u_${Date.now()}`,
      sender: 'user',
      mode,
      text: prompt.trim(),
      timestamp: new Date().toLocaleTimeString('id-ID'),
    };
    setMessages((prev) => [...prev, userMsg]);
    setJustCompleted(false);
    setLoading(true);
    haptic('tap');

    try {
      const resp = await fetch('/api/farmo-ai/analyze', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          tenantId: tenant.tenantId,
          mode,
          prompt: prompt.trim(),
          resetSession,
        }),
      });
      const data = (await resp.json()) as {
        answer?: string;
        estimatedTokens?: number;
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || 'Gagal menjalankan FARMO AI.');
      }

      const aiMsg: AiMessage = {
        id: `a_${Date.now()}`,
        sender: 'assistant',
        mode,
        text: data.answer || 'Tidak ada jawaban.',
        timestamp: new Date().toLocaleTimeString('id-ID'),
      };
      setMessages((prev) => [...prev, aiMsg]);
      setJustCompleted(true);
      haptic('success');

      if (
        typeof data.estimatedTokens === 'number' &&
        Number.isFinite(data.estimatedTokens) &&
        data.estimatedTokens > 0 &&
        role === 'tenant_super_admin'
      ) {
        await updateDoc(doc(db, 'tenants', tenant.tenantId), {
          aiTokensUsed: increment(Math.round(data.estimatedTokens)),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal terhubung ke FARMO AI.';
      onNotify(msg, 'error');
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          sender: 'assistant',
          mode,
          text: `Peringatan Sistem: ${msg}`,
          timestamp: new Date().toLocaleTimeString('id-ID'),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#0C3B2E] dark:text-[#EAF3ED]">
            FARMO AI — Business Intelligence &amp; Farm Analyst
          </h2>
          <p className="text-xs text-[#5B6D62] dark:text-[#96AEA0] mt-0.5">
            Konteks terisolasi strictly untuk tenant <strong>{tenant.name}</strong> ({tenant.tenantId}) · Peran Anda: {role}
          </p>
        </div>
        <MotionButton
          type="button"
          onClick={() => {
            setMessages([]);
            setJustCompleted(false);
            onNotify('Sesi percakapan FARMO AI direset.');
          }}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#D4DFD7] dark:border-[#244435]"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Reset Sesi
        </MotionButton>
      </div>

      {/* Original FARMO HUB Siri-inspired Organic Mesh & Waveform Stage */}
      <FarmoAiWaveform status={aiStatus} />

      <div className="p-3.5 rounded-xl border border-[#D4DFD7] dark:border-[#1B3529] bg-white dark:bg-[#0D1E17] flex items-start gap-3 text-xs text-[#5B6D62] dark:text-[#96AEA0]">
        <ShieldAlert className="w-4 h-4 text-[#BB8A52] shrink-0 mt-0.5" />
        <div>
          <strong className="text-[#0C3B2E] dark:text-[#EAF3ED]">AI Guardrails Aktif:</strong> FARMO AI hanya membaca data tenant aktif melalui backend terotorisasi, bersifat read-only (tidak dapat mengubah transaksi, jurnal, atau profit sharing), dan membedakan data aktual dengan estimasi.
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        <PanelCard title="Mode Analis FARMO AI" className="lg:col-span-1">
          <div className="space-y-1.5">
            {MODE_PRESETS.map((m) => (
              <MotionButton
                key={m.id}
                type="button"
                onClick={() => {
                  setMode(m.id);
                  setPrompt(m.samplePrompt);
                  setJustCompleted(false);
                }}
                className={`w-full text-left px-3 py-2.5 rounded-lg text-xs font-medium transition-colors justify-start ${
                  mode === m.id
                    ? 'bg-[#0C3B2E] text-white'
                    : 'hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] text-[#111C17] dark:text-[#EDF3EF]'
                }`}
              >
                {m.label}
              </MotionButton>
            ))}
          </div>
        </PanelCard>

        <PanelCard title="Konsultasi & Generator Laporan AI" className="lg:col-span-3">
          <div className="space-y-4">
            <div className="h-[360px] overflow-y-auto farmo-momentum-scroll space-y-3 p-4 rounded-xl bg-[#F6F8F6] dark:bg-[#091611] border border-[#E2E8E3] dark:border-[#1B3529]">
              {messages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center text-xs text-[#5B6D62] space-y-2">
                  <Bot className="w-7 h-7 text-[#6D9773]" />
                  <div className="font-semibold text-[#0C3B2E] dark:text-[#EAF3ED]">
                    FARMO AI siap menganalisis data {tenant.name}
                  </div>
                  <p className="max-w-md">
                    Pilih mode analis di sebelah kiri atau ketik pertanyaan bisnis Anda di bawah ini.
                  </p>
                </div>
              ) : (
                messages.map((m) => (
                  <motion.div
                    key={m.id}
                    initial={effectiveMode === 'minimal' ? false : { opacity: 0, y: 8, scale: 0.985 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    transition={getTransitionForMode(effectiveMode, 'short', true)}
                    className={`p-3.5 rounded-xl text-xs whitespace-pre-wrap leading-relaxed ${
                      m.sender === 'user'
                        ? 'bg-[#0C3B2E] text-white ml-8'
                        : 'bg-white dark:bg-[#0D1E17] border border-[#E2E8E3] dark:border-[#1B3529] mr-8'
                    }`}
                  >
                    <div className="text-[10px] opacity-75 mb-1 font-mono">
                      {m.sender === 'user' ? 'Anda' : 'FARMO AI'} · {m.mode} · {m.timestamp}
                    </div>
                    {m.text}
                  </motion.div>
                ))
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleAnalyze(false);
              }}
              className="flex gap-2"
            >
              <input
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Tanyakan kondisi keuangan, produksi baglog, anomali OPEX, atau minta ringkasan laporan..."
                className="flex-1 px-4 py-2.5 text-xs rounded-xl border border-[#D4DFD7] dark:border-[#244435] bg-transparent farmo-input-focus"
              />
              <MotionButton
                type="submit"
                motionState={loading ? 'loading' : 'idle'}
                loadingLabel="Menganalisis..."
                disabled={loading || !prompt.trim()}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-semibold rounded-xl bg-[#0C3B2E] text-white hover:bg-[#145240] disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                Analisis
              </MotionButton>
            </form>
          </div>
        </PanelCard>
      </div>
    </div>
  );
}


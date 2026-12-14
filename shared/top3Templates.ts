export interface Top3TemplateWinnerInput {
  rank: 1 | 2 | 3;
  nama: string;
  poin: number;
}

export interface Top3TemplateMeta {
  id: string;
  label: string;
  vibe: string;
}

export interface Top3RenderParams {
  matkul: string;
  kelasLabel?: string;
  winners: Top3TemplateWinnerInput[];
}

export function escapeTelegramHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export const TOP3_ANNOUNCEMENT_TEMPLATES: Top3TemplateMeta[] = [
  { id: "klasik_apresiasi", label: "Klasik Apresiasi", vibe: "Resmi & penuh apresiasi" },
  { id: "podium_semangat", label: "Podium Semangat", vibe: "Energik & memotivasi" },
  { id: "highlight_kode", label: "Highlight Ngoding", vibe: "Santai & akrab" },
  { id: "kehormatan_akademik", label: "Kehormatan Akademik", vibe: "Formal & membanggakan" },
  { id: "bintang_pekan", label: "Bintang Kelas", vibe: "Ceria & inspiratif" },
  { id: "sprint_selesai", label: "Sprint Selesai", vibe: "Gaya tim developer" },
  { id: "catatan_prestasi", label: "Catatan Prestasi", vibe: "Hangat & reflektif" },
  { id: "juara_konsisten", label: "Juara Konsisten", vibe: "Apresiasi kerja keras" },
  { id: "inspirasi_santri", label: "Inspirasi Mahasantri", vibe: "Kolaboratif & positif" },
  { id: "penutup_manis", label: "Penutup Manis", vibe: "Ringkas & to the point" },
];

function getWinnerByRank(winners: Top3TemplateWinnerInput[], rank: 1 | 2 | 3): Top3TemplateWinnerInput {
  const found = winners.find((w) => w.rank === rank);
  return found || winners[rank - 1] || { rank, nama: "-", poin: 0 };
}

export function pickNextTop3TemplateForGroup(usedIds: string[] = []): {
  template: Top3TemplateMeta;
  cycleReset: boolean;
} {
  const usedSet = new Set(usedIds);
  const unused = TOP3_ANNOUNCEMENT_TEMPLATES.filter((t) => !usedSet.has(t.id));
  if (unused.length > 0) {
    return { template: unused[0], cycleReset: false };
  }
  return { template: TOP3_ANNOUNCEMENT_TEMPLATES[0], cycleReset: true };
}

export function renderTop3Announcement(templateId: string, params: Top3RenderParams): string {
  const mkUpper = escapeTelegramHtml(params.matkul.trim().toUpperCase());
  const mkNormal = escapeTelegramHtml(params.matkul.trim());
  const kelasNote = params.kelasLabel && params.kelasLabel !== "Semua Kelas"
    ? ` (Kelas ${escapeTelegramHtml(params.kelasLabel)})`
    : "";

  const w1 = getWinnerByRank(params.winners, 1);
  const w2 = getWinnerByRank(params.winners, 2);
  const w3 = getWinnerByRank(params.winners, 3);

  const n1 = escapeTelegramHtml(w1.nama);
  const n2 = escapeTelegramHtml(w2.nama);
  const n3 = escapeTelegramHtml(w3.nama);
  const p1 = Number(w1.poin) || 0;
  const p2 = Number(w2.poin) || 0;
  const p3 = Number(w3.poin) || 0;

  switch (templateId) {
    case "podium_semangat":
      return (
        `🚀 <b>PODIUM JUARA: ${mkUpper}${kelasNote}</b> 🚀\n\n` +
        `Assalamu'alaikum teman-teman! Rekap nilai akhir untuk <b>${mkNormal}${kelasNote}</b> sudah rampung.\n\n` +
        `Saatnya kita beri tepuk tangan meriah untuk tiga mahasantri dengan performa paling menonjol! 👏\n\n` +
        `🥇 <b>Juara 1:</b> ${n1}\n` +
        `🎁 <b>Bonus Poin:</b> +${p1} Poin\n\n` +
        `🥈 <b>Juara 2:</b> ${n2}\n` +
        `🎁 <b>Bonus Poin:</b> +${p2} Poin\n\n` +
        `🥉 <b>Juara 3:</b> ${n3}\n` +
        `🎁 <b>Bonus Poin:</b> +${p3} Poin\n\n` +
        `✨ Poin sudah masuk otomatis ke saldo masing-masing juara.\n` +
        `Yang belum naik podium kali ini, terus asah skill dan kejar di sesi berikutnya! 💪🔥`
      );

    case "highlight_kode":
      return (
        `💻 <b>HALL OF FAME: ${mkUpper}${kelasNote}</b> 🏆\n\n` +
        `Mantap! Penilaian mata kuliah <b>${mkNormal}${kelasNote}</b> resmi selesai direkap.\n\n` +
        `Ini dia tiga nama yang paling bersinar dan berhasil mengamankan posisi 3 besar:\n\n` +
        `🥇 <b>Peringkat 1 — ${n1}</b>\n` +
        `🎁 Apresiasi: +${p1} Poin\n\n` +
        `🥈 <b>Peringkat 2 — ${n2}</b>\n` +
        `🎁 Apresiasi: +${p2} Poin\n\n` +
        `🥉 <b>Peringkat 3 — ${n3}</b>\n` +
        `🎁 Apresiasi: +${p3} Poin\n\n` +
        `🙌 Selamat buat para juara! Semua poin sudah langsung dikreditkan ke akun kalian.\n` +
        `Tetap konsisten ngoding, eksplorasi, dan saling bantu di kelas! ⚡🚀`
      );

    case "kehormatan_akademik":
      return (
        `🏅 <b>APRESIASI PRESTASI: ${mkUpper}${kelasNote}</b> 🏅\n\n` +
        `Rekapitulasi capaian belajar mata kuliah <b>${mkNormal}${kelasNote}</b> telah diverifikasi oleh pengajar.\n\n` +
        `Dengan bangga kami umumkan tiga peraih nilai tertinggi:\n\n` +
        `🥇 <b>Juara 1:</b> ${n1}\n` +
        `🎁 Hadiah: +${p1} Poin\n\n` +
        `🥈 <b>Juara 2:</b> ${n2}\n` +
        `🎁 Hadiah: +${p2} Poin\n\n` +
        `🥉 <b>Juara 3:</b> ${n3}\n` +
        `🎁 Hadiah: +${p3} Poin\n\n` +
        `📌 Tambahan poin sudah tercatat pada riwayat masing-masing akun.\n` +
        `Semoga capaian ini menginspirasi seluruh mahasantri untuk terus menjaga kualitas belajar! 🌟`
      );

    case "bintang_pekan":
      return (
        `🌟 <b>TIGA BINTANG TERBAIK — ${mkUpper}${kelasNote}</b> 🌟\n\n` +
        `Kabar gembira buat kelas! Setelah seluruh nilai <b>${mkNormal}${kelasNote}</b> dikumpulkan, terpilih 3 mahasantri dengan capaian tertinggi.\n\n` +
        `🥇 <b>Terbaik 1:</b> ${n1}\n` +
        `🎁 Reward: +${p1} Poin\n\n` +
        `🥈 <b>Terbaik 2:</b> ${n2}\n` +
        `🎁 Reward: +${p2} Poin\n\n` +
        `🥉 <b>Terbaik 3:</b> ${n3}\n` +
        `🎁 Reward: +${p3} Poin\n\n` +
        `🎉 Barakallah untuk para peraih peringkat! Poin sudah aktif di akun bot kalian.\n` +
        `Terus nyalakan semangat kolaborasi dan jangan pernah berhenti bertumbuh! 🔥✨`
      );

    case "sprint_selesai":
      return (
        `⚡ <b>REKAP FINAL: ${mkUpper}${kelasNote}</b> ⚡\n\n` +
        `Satu lagi mata kuliah berhasil kita tuntaskan bersama! Berikut tiga mahasantri dengan skor paling solid di <b>${mkNormal}${kelasNote}</b>:\n\n` +
        `🥇 <b>Top 1:</b> ${n1}\n` +
        `🎁 Hadiah: +${p1} Poin\n\n` +
        `🥈 <b>Top 2:</b> ${n2}\n` +
        `🎁 Hadiah: +${p2} Poin\n\n` +
        `🥉 <b>Top 3:</b> ${n3}\n` +
        `🎁 Hadiah: +${p3} Poin\n\n` +
        `✅ Poin penghargaan sudah dikirim ke saldo masing-masing.\n` +
        `Yuk tetap gaspol di proyek dan mata kuliah selanjutnya! 💻🔥`
      );

    case "catatan_prestasi":
      return (
        `📚 <b>CATATAN PRESTASI: ${mkUpper}${kelasNote}</b> 🏆\n\n` +
        `Setiap tugas, latihan, dan ujian yang kalian kerjakan membuahkan hasil. Pada mata kuliah <b>${mkNormal}${kelasNote}</b>, berikut 3 besar peraih skor tertinggi:\n\n` +
        `🥇 <b>Juara 1:</b> ${n1}\n` +
        `🎁 +${p1} Poin\n\n` +
        `🥈 <b>Juara 2:</b> ${n2}\n` +
        `🎁 +${p2} Poin\n\n` +
        `🥉 <b>Juara 3:</b> ${n3}\n` +
        `🎁 +${p3} Poin\n\n` +
        `💫 Poin telah ditambahkan ke masing-masing akun dan siap dikumpulkan untuk klaim hadiah.\n` +
        `Terus pertahankan rasa ingin tahu dan etos belajar yang positif! 🌱`
      );

    case "juara_konsisten":
      return (
        `🎯 <b>PERINGKAT 3 BESAR: ${mkUpper}${kelasNote}</b> 🎯\n\n` +
        `Konsistensi selalu terbayar! Setelah evaluasi akhir <b>${mkNormal}${kelasNote}</b>, tiga nama berikut menempati posisi teratas:\n\n` +
        `🥇 <b>Juara 1:</b> ${n1}\n` +
        `🎁 Bonus: +${p1} Poin\n\n` +
        `🥈 <b>Juara 2:</b> ${n2}\n` +
        `🎁 Bonus: +${p2} Poin\n\n` +
        `🥉 <b>Juara 3:</b> ${n3}\n` +
        `🎁 Bonus: +${p3} Poin\n\n` +
        `🎊 Selamat atas pencapaiannya! Poin sudah masuk ke leaderboard masing-masing.\n` +
        `Mari jadikan momen ini penyemangat bersama agar seluruh kelas semakin maju! 🚀`
      );

    case "inspirasi_santri":
      return (
        `✨ <b>SOROTAN JUARA: ${mkUpper}${kelasNote}</b> ✨\n\n` +
        `Terima kasih untuk seluruh teman-teman yang sudah berjuang di mata kuliah <b>${mkNormal}${kelasNote}</b>.\n\n` +
        `Apresiasi spesial kali ini jatuh kepada tiga mahasantri terbaik:\n\n` +
        `🥇 <b>Juara 1:</b> ${n1}\n` +
        `🎁 Hadiah: +${p1} Poin\n\n` +
        `🥈 <b>Juara 2:</b> ${n2}\n` +
        `🎁 Hadiah: +${p2} Poin\n\n` +
        `🥉 <b>Juara 3:</b> ${n3}\n` +
        `🎁 Hadiah: +${p3} Poin\n\n` +
        `🥳 Poin telah otomatis ditambahkan ke akun pemenang.\n` +
        `Terus saling dukung, berbagi ilmu, dan berkarya bareng! 💡💻`
      );

    case "penutup_manis":
      return (
        `🏆 <b>TOP 3 MAHASANTRI: ${mkUpper}${kelasNote}</b> 🏆\n\n` +
        `Penilaian mata kuliah <b>${mkNormal}${kelasNote}</b> sudah final. Selamat kepada tiga peraih peringkat teratas:\n\n` +
        `🥇 <b>Juara 1:</b> ${n1} (+${p1} Poin)\n` +
        `🥈 <b>Juara 2:</b> ${n2} (+${p2} Poin)\n` +
        `🥉 <b>Juara 3:</b> ${n3} (+${p3} Poin)\n\n` +
        `🎁 Poin sudah resmi masuk ke akun masing-masing!\n` +
        `Semangat terus belajar dan praktik ngodingnya untuk teman-teman semua! 🔥💻`
      );

    case "klasik_apresiasi":
    default:
      return (
        `🏆 <b>PENGUMUMAN: TOP 3 MATA KULIAH ${mkUpper}${kelasNote}</b> 🏆\n\n` +
        `Halo, teman-teman! Sesi penilaian untuk mata kuliah <b>${mkNormal}${kelasNote}</b> telah selesai.\n\n` +
        `Berdasarkan hasil rekapitulasi, mari kita beri apresiasi kepada tiga mahasantri terbaik yang berhasil meraih skor tertinggi! 🚀\n\n` +
        `🥇 <b>Juara 1:</b> ${n1}\n` +
        `🎁 <b>Hadiah:</b> +${p1} Poin\n\n` +
        `🥈 <b>Juara 2:</b> ${n2}\n` +
        `🎁 <b>Hadiah:</b> +${p2} Poin\n\n` +
        `🥉 <b>Juara 3:</b> ${n3}\n` +
        `🎁 <b>Hadiah:</b> +${p3} Poin\n\n` +
        `✨ Selamat kepada para juara atas kerja keras dan dedikasinya! Poin telah berhasil ditambahkan ke akun masing-masing.\n\n` +
        `Semoga prestasi ini menjadi motivasi bagi yang lainnya untuk terus semangat belajar dan ngoding! 🔥💻`
      );
  }
}

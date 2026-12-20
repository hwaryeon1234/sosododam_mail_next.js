/** 주요 메일 서비스 IMAP/SMTP 기본값 */
export interface ProviderPreset {
  key: string;
  label: string;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  note?: string;
}

export const PRESETS: ProviderPreset[] = [
  { key: "gmail", label: "Gmail", imapHost: "imap.gmail.com", imapPort: 993, imapSecure: true, smtpHost: "smtp.gmail.com", smtpPort: 465, smtpSecure: true, note: "Google 계정의 2단계 인증 후 '앱 비밀번호'를 사용하세요." },
  { key: "icloud", label: "iCloud", imapHost: "imap.mail.me.com", imapPort: 993, imapSecure: true, smtpHost: "smtp.mail.me.com", smtpPort: 587, smtpSecure: false, note: "Apple ID 설정에서 발급한 '앱 암호'를 사용하세요." },
  { key: "naver", label: "네이버", imapHost: "imap.naver.com", imapPort: 993, imapSecure: true, smtpHost: "smtp.naver.com", smtpPort: 465, smtpSecure: true, note: "네이버 메일 환경설정에서 IMAP/SMTP 사용을 켜 주세요. 2단계 인증 시 애플리케이션 비밀번호 필요." },
  { key: "daum", label: "다음/카카오", imapHost: "imap.daum.net", imapPort: 993, imapSecure: true, smtpHost: "smtp.daum.net", smtpPort: 465, smtpSecure: true, note: "다음 메일 환경설정에서 IMAP 사용을 켜 주세요." },
  { key: "outlook", label: "Outlook", imapHost: "outlook.office365.com", imapPort: 993, imapSecure: true, smtpHost: "smtp.office365.com", smtpPort: 587, smtpSecure: false },
  { key: "worksmobile", label: "네이버웍스", imapHost: "imap.worksmobile.com", imapPort: 993, imapSecure: true, smtpHost: "smtp.worksmobile.com", smtpPort: 465, smtpSecure: true },
  { key: "custom", label: "직접 입력", imapHost: "", imapPort: 993, imapSecure: true, smtpHost: "", smtpPort: 465, smtpSecure: true },
];

/** 이메일 도메인으로 프리셋 추정 */
export function guessPreset(email: string): ProviderPreset | undefined {
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  if (/^(gmail|googlemail)\.com$/.test(domain)) return PRESETS[0];
  if (/^(icloud|me|mac)\.com$/.test(domain)) return PRESETS[1];
  if (domain === "naver.com") return PRESETS[2];
  if (/^(daum\.net|hanmail\.net|kakao\.com)$/.test(domain)) return PRESETS[3];
  if (/^(outlook|hotmail|live)\.(com|kr)$/.test(domain)) return PRESETS[4];
  return undefined;
}

/** 계정 색상 배지 팔레트 (채도를 낮춘 차분한 톤) */
export const ACCOUNT_COLORS = [
  "#4F7FD9", "#D9734E", "#4E9F7A", "#C9A227", "#8A6FC4", "#D46A86",
  "#3E9AAE", "#A8743E", "#6C7A92", "#7FA34A", "#B5566B", "#5A6ACF",
];

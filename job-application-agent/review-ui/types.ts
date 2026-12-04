export type Stage = 'Discovered' | 'Awaiting review' | 'Approved' | 'Submitted' | 'Needs input' | 'Unconfirmed' | 'Rejected' | 'Interview' | 'Offer' | 'Skipped' | 'Failed';
export interface Job { id: string; company: string; title: string; location: string; salary?: string; description: string; url: string; applyUrl?: string; postedAt?: string }
export interface Answer { label: string; value: string; key: string }
export interface Packet { supported: boolean; pdfHash: string; fingerprint: string; answers: Answer[]; contact: Record<string, string>; standingAnswers?: Record<string, unknown>; preparedAt: string }
export interface CV { pdf: string; docx: string; pages: number; pdfHash: string; claimDraft?: string }
export interface Review { focus: string; summary?: string; includedKeywords: string[]; keywordsToReview: string[]; evidence: { source: string; final: string; generated?: boolean }[]; classroomExamples?: string[]; proposedClaims?: { text: string; verify: string }[]; requirementCoverage?: { requirement: string; status: string }[]; contexts?: { name: string }[] }
export interface Application { job: Job; cv: CV | null; packet: Packet | null; status: string; approved: boolean; currentFiles: boolean; supported: boolean; canSubmit: boolean; attempted: boolean; confirmation: { confirmedAt: string; url: string } | null; input: string[]; review: Review | null; assessment: { score: number; skills: string[]; eligible: boolean } }
export interface Operation { id: string; action: string; ids: string[]; status: 'running' | 'finished' | 'failed'; output: string; startedAt: string }
export interface Data { token: string; rows: Application[]; batch: { id: string }[]; operations: Operation[] }

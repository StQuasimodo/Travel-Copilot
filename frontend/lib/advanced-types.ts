import type { TripDetail, TripSummary, RequirementReview } from './types';

export type WorkspaceSection = 'rates' | 'quotes' | 'facts' | 'reminders';
export interface WorkspaceEntry extends Record<string, unknown> { id:string; source:string }
export interface WorkspaceReport { detail:TripDetail; revision:number; state_token:string; sections:Record<string, WorkspaceEntry[]>;
  impacts?:Array<{day_index:number;activity_key:string;title:string;kind:string;message:string;delay_minutes:number|null;source_label:string;expires_at:string;notice:string}> }
export interface AgentJob { id:string; state:string; phase:string; attempts:number; error_code:string|null; result_version:number|null }
export interface Conversation { id:string; revision:number; stale:boolean; ready:boolean; next_question:RequirementReview['questions'][number]|null;
  messages:Array<{ tool:string|null; question:string|null; answer:string|null; output:unknown }>; draft:Record<string,unknown>; notices:string[] }
export interface AgentReport { conversations:Conversation[]; jobs:AgentJob[] }
export interface ShareEntry { id:string; revoked:boolean; expires_at:string }
export interface ShareCreated { id:string; path:string; expires_at:string }
export interface JourneyStop extends TripSummary {
  anchor?: { lng: number; lat: number; coordinate_system: string; place_name: string } | null;
}
export interface Journey { id:string; title:string; stops:JourneyStop[]; revision:number; date_warnings?:string[];
  transfers:Array<{ from_index:number; title:string; starts_at:string; ends_at:string; timezone:string; note:string }>; notice:string }
export interface OfflineWorkfile { format:string; schema_version:1; key:string; trip_id:string; baseline:Record<string,string>;
  detail:TripDetail; execution:{items:Array<{day_index:number;activity_key:string;completed:boolean}>}; recap:{reflection:string} }
export interface PatchPreview { can_apply:boolean; conflicts:string[]; operation_count:number; operations:unknown[]; preview_token:string; notice:string }
export interface ExtractedText { content:string; truncated:boolean; method:string; file_name?:string; source_url?:string; notice:string }
export interface PublicTrip { destination:string; version:number; readonly:true; expires_at:string;
  days:Array<{day_index:number;date:string|null;activities:Array<{title:string;start_time:string;end_time:string;kind:string;place?:{name:string;address:string|null;source:string;confidence:string}}>}> }

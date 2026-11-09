import type { TripExportOptions } from '../types';

export const DEFAULT_EXPORT_OPTIONS: TripExportOptions = {
  includeBudget: true, includeExperiences: true, includeNotes: false, includePreflight: false, includeExecution: false,
  includeCosts: true, includeRequirements: true, includeContacts: true, includeNarratives: true, includeExpenses: false, includeReflection: false,
  includeReservations: false, includeReservationNotes: false,
};

export const COMPACT_EXPORT_OPTIONS: TripExportOptions = {
  includeBudget: false, includeExperiences: false, includeNotes: false, includePreflight: false, includeExecution: false,
  includeCosts: false, includeRequirements: false, includeContacts: false, includeNarratives: false, includeExpenses: false, includeReflection: false,
  includeReservations: false, includeReservationNotes: false,
};

/** The cost parent switch also gates both current and historical fee attachments. */
export function exportIncludesBudget(options: TripExportOptions): boolean {
  return options.includeCosts !== false && options.includeBudget;
}

export function normalizeExportOptions(options: TripExportOptions): TripExportOptions {
  return { ...DEFAULT_EXPORT_OPTIONS, ...options, includeBudget: exportIncludesBudget(options), includeExpenses: exportIncludesExpenses(options),
    includeReservationNotes: options.includeReservations === true && options.includeReservationNotes === true };
}

export function exportIncludesExpenses(options: TripExportOptions): boolean {
  return options.includeCosts !== false && options.includeExpenses === true;
}

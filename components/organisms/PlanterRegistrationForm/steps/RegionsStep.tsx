'use client';

import { Controller } from 'react-hook-form';
import type { UseFormReturn } from 'react-hook-form';
import { cn } from '@/lib/utils';
import { OPERATING_REGIONS } from '@/lib/types/planter';
import type { PlanterRegistrationFormData } from '@/lib/schemas/planter-registration';
import { CheckCircle2 } from 'lucide-react';

interface RegionsStepProps {
  form: UseFormReturn<PlanterRegistrationFormData>;
}

const COUNTRIES = [
  ['NG', 'Nigeria'], ['GH', 'Ghana'], ['SN', 'Senegal'], ['CI', "Côte d’Ivoire"],
  ['ML', 'Mali'], ['BF', 'Burkina Faso'], ['KE', 'Kenya'], ['TZ', 'Tanzania'],
  ['UG', 'Uganda'], ['ET', 'Ethiopia'], ['RW', 'Rwanda'], ['BI', 'Burundi'],
  ['MZ', 'Mozambique'], ['ZM', 'Zambia'], ['ZW', 'Zimbabwe'], ['MW', 'Malawi'],
  ['ZA', 'South Africa'], ['ID', 'Indonesia'], ['PH', 'Philippines'], ['VN', 'Vietnam'],
  ['KH', 'Cambodia'], ['MM', 'Myanmar'], ['IN', 'India'], ['BD', 'Bangladesh'],
  ['NP', 'Nepal'], ['LK', 'Sri Lanka'], ['PK', 'Pakistan'], ['BR', 'Brazil'],
  ['CO', 'Colombia'], ['PE', 'Peru'], ['EC', 'Ecuador'], ['BO', 'Bolivia'],
  ['GT', 'Guatemala'], ['HN', 'Honduras'], ['NI', 'Nicaragua'], ['CR', 'Costa Rica'],
  ['PA', 'Panama'],
] as const;

/** Step 3 — select the registration country and all operating regions. */
export function RegionsStep({ form }: RegionsStepProps) {
  return (
    <div className="space-y-6">
      <Controller
        control={form.control}
        name="countryCode"
        render={({ field, fieldState }) => (
          <div className="space-y-2">
            <label htmlFor="planter-country" className="block text-sm font-medium">
              Country of operation
            </label>
            <select
              {...field}
              id="planter-country"
              className={cn(
                'w-full rounded-lg border border-input bg-background px-3 py-2 text-sm',
                fieldState.error && 'border-destructive'
              )}
              aria-invalid={!!fieldState.error}
              aria-describedby="planter-country-error"
            >
              <option value="">Select your country</option>
              {COUNTRIES.map(([code, name]) => (
                <option key={code} value={code}>{name}</option>
              ))}
            </select>
            {fieldState.error && (
              <p id="planter-country-error" className="text-xs text-destructive" role="alert">
                {fieldState.error.message}
              </p>
            )}
          </div>
        )}
      />

      <Controller
        control={form.control}
        name="regions"
        render={({ field, fieldState }) => {
          const selected = new Set(field.value ?? []);
          const toggle = (id: string) => {
            const next = new Set(selected);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            field.onChange(Array.from(next));
          };

          return (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Select all regions where you are able to plant trees. You can update this later.
              </p>
              <div
                className="grid grid-cols-1 sm:grid-cols-2 gap-3"
                role="group"
                aria-label="Operating regions"
              >
                {OPERATING_REGIONS.map((region) => {
                  const isSelected = selected.has(region.id);
                  return (
                    <button
                      key={region.id}
                      type="button"
                      id={`region-${region.id}`}
                      aria-pressed={isSelected}
                      onClick={() => toggle(region.id)}
                      className={cn(
                        'relative text-left rounded-2xl border-2 p-4 transition-all duration-200',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stellar-blue',
                        isSelected
                          ? 'border-stellar-blue bg-stellar-blue/10 shadow-sm shadow-stellar-blue/20'
                          : 'border-border hover:border-stellar-blue/40 hover:bg-muted/50'
                      )}
                    >
                      {isSelected && (
                        <span className="absolute top-3 right-3 text-stellar-blue">
                          <CheckCircle2 className="h-4 w-4" />
                        </span>
                      )}
                      <div className="flex items-start gap-3">
                        <span className="text-2xl leading-none" role="img" aria-hidden="true">
                          {region.emoji}
                        </span>
                        <div>
                          <p className={cn('font-semibold text-sm', isSelected && 'text-stellar-blue')}>
                            {region.label}
                          </p>
                          <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                            {region.description}
                          </p>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center justify-between">
                {fieldState.error ? (
                  <p className="text-xs text-destructive" role="alert">{fieldState.error.message}</p>
                ) : <span />}
                <p className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
                  {selected.size} region{selected.size !== 1 ? 's' : ''} selected
                </p>
              </div>
            </div>
          );
        }}
      />
    </div>
  );
}

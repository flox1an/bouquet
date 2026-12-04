import { cn } from '@/lib/utils';
import { Check } from 'lucide-react';

type Step = {
  label: string;
};

type StepsProps = {
  steps: Step[];
  currentStep: number;
  className?: string;
};

export function Steps({ steps, currentStep, className }: StepsProps) {
  return (
    <ol className={cn('flex flex-wrap items-center gap-1.5 text-xs', className)} aria-label="Progress">
      {steps.map((step, index) => {
        const isCompleted = index < currentStep;
        const isCurrent = index === currentStep;

        return (
          <li key={step.label} className="flex items-center gap-1.5">
            {index > 0 && <span className="h-px w-4 bg-border" aria-hidden="true" />}
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-medium transition-colors',
                isCurrent && 'bg-primary/12 text-primary',
                isCompleted && 'text-foreground',
                !isCurrent && !isCompleted && 'text-muted-foreground'
              )}
              aria-current={isCurrent ? 'step' : undefined}
            >
              <span
                className={cn(
                  'flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-semibold tabular-nums',
                  isCompleted && 'bg-success/15 text-success',
                  isCurrent && 'bg-primary text-primary-foreground',
                  !isCurrent && !isCompleted && 'border border-border text-muted-foreground'
                )}
              >
                {isCompleted ? <Check className="h-2.5 w-2.5" aria-hidden="true" /> : index + 1}
              </span>
              <span className="hidden sm:inline">{step.label}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

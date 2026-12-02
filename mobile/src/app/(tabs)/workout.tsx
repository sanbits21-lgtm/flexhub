import { useState } from 'react';
import { PlanShell } from '../../components/PlanShell';
import { WorkoutBody } from '../../components/PlanBody';
import type { WorkoutPlan } from '../../lib/api';

export default function Workout() {
  const [days, setDays] = useState(3);
  return (
    <PlanShell<WorkoutPlan>
      type="workout"
      title="Workout"
      noun="workout plan"
      extra={{ days, setDays }}
      render={(plan) => <WorkoutBody plan={plan} />}
    />
  );
}

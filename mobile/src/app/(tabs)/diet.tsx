import { PlanShell } from '../../components/PlanShell';
import { DietBody } from '../../components/PlanBody';
import type { DietPlan } from '../../lib/api';

export default function Diet() {
  return (
    <PlanShell<DietPlan>
      type="diet"
      title="Diet"
      noun="diet plan"
      render={(plan) => <DietBody plan={plan} />}
    />
  );
}

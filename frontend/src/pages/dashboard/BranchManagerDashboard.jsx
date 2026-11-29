import BranchOverview from './BranchOverview';

// The branch manager's dashboard is the overview of their own branch (the server scopes it; they cannot ask for another).
export default function BranchManagerDashboard() {
  return <BranchOverview />;
}

import { Component } from 'react';
import { isLoadError } from '../utils/loadError';

// Pages are fetched when first opened. If one cannot be, say so and offer a reload instead of leaving a blank screen. Any other
// error is passed on untouched, so it behaves (and is reported) as it did before.
export default class LoadBoundary extends Component {
  state = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error) {
    return { error };
  }

  static getDerivedStateFromProps(props, state) {
    return props.resetKey === state.resetKey ? null : { error: null, resetKey: props.resetKey };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (!isLoadError(error)) throw error;
    return (
      <div role="alert" className="p-8 text-center">
        <p className="text-sm text-gray-600 dark:text-gray-300">This page could not be loaded. Check your connection, then reload.</p>
        <button type="button" onClick={() => window.location.reload()} className="mt-3 rounded bg-accent-strong px-4 py-2 text-white dark:bg-accent dark:font-semibold dark:text-accent-ink">Reload</button>
      </div>
    );
  }
}

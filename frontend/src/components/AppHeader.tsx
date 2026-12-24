import { NavLink } from "react-router-dom";
import ThemePicker from "./ThemePicker";

export default function AppHeader() {
  return (
    <header className="app-header">
      <NavLink to="/" className="brand" aria-label="CharchaNotes home">
        <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
          <path d="M4 9a5 5 0 0 1 5-5h9a5 5 0 0 1 5 5v5a5 5 0 0 1-5 5h-6l-5 4v-4.4A5 5 0 0 1 4 14z" />
          <path d="M26 12.5a4 4 0 0 1 2 3.5v5a4 4 0 0 1-2 3.5V28l-4-3h-5a4 4 0 0 1-3.2-1.6" />
        </svg>
        CharchaNotes
      </NavLink>

      <div className="app-header-end">
        <nav className="app-nav">
          <NavLink to="/" end>
            Meetings
          </NavLink>
          <NavLink to="/ask">Ask</NavLink>
          <NavLink to="/settings">Settings</NavLink>
        </nav>
        <ThemePicker />
      </div>
    </header>
  );
}

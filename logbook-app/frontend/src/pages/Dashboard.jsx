import { Link } from "react-router-dom";

export default function Dashboard() {
  return (
    <>
      <h1>Dashboard</h1>
      <div className="big-actions">
        <Link to="/entry">Excel Entry<small>Create a logbook from a template and fill in its tables.</small></Link>
        <Link to="/scan">Scan Logbook<small>Photograph pages, or upload a PDF or Excel file.</small></Link>
        <Link to="/insights">Insights<small>Search and analyse data across all your logbooks.</small></Link>
      </div>
    </>
  );
}

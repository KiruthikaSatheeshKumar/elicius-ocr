import { Link } from "react-router-dom";
import { Card } from "antd";
import { BarChartOutlined, FormOutlined, ScanOutlined } from "@ant-design/icons";

const ACTIONS = [
  ["/entry", "Excel Entry", "Create a logbook from a template and fill in its tables.", <FormOutlined />],
  ["/scan", "Scan Logbook", "Photograph pages, or upload a PDF or Excel file.", <ScanOutlined />],
  ["/insights", "Insights", "Search and analyse data across all your logbooks.", <BarChartOutlined />],
];

export default function Dashboard() {
  return (
    <>
      <h1><center>Dashboard</center></h1>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-5">
        {ACTIONS.map(([to, title, text, icon]) => (
          <Link key={to} to={to}>
            <Card hoverable className="h-full">
              <div className="text-4xl text-brand-600 mb-3">{icon}</div>
              <Card.Meta title={<span className="text-xl">{title}</span>} description={text} />
            </Card>
          </Link>
        ))}
      </div>
    </>
  );
}

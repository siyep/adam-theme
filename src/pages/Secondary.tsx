import type { RouteValue } from "../dstatus-theme";
import { NodePage } from "./NodePage";
import { NetworkQualityPage } from "./NetworkQualityPage";
import { ServiceStatusPage } from "./ServiceStatusPage";

export default function Secondary({ route }: { route: RouteValue }) {
  switch (route.page) {
    case "node": return <NodePage sid={route.params.sid!} />;
    case "network-quality": return <NetworkQualityPage />;
    case "service-status": return <ServiceStatusPage serviceKey={route.params.key} />;
  }
  return null;
}

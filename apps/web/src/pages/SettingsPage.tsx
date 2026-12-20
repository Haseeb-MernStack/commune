import { Link } from "react-router-dom";
import AccountData from "../components/AccountData";
import ApiTokens from "../components/ApiTokens";
import SecurityActivity from "../components/SecurityActivity";
import PrivacySettings from "../components/PrivacySettings";
import BlockedUsers from "../components/BlockedUsers";
import AccentSettings from "../components/AccentSettings";
import ThemeSettings from "../components/ThemeSettings";
import TextSizeSettings from "../components/TextSizeSettings";

export default function SettingsPage() {
  return (
    <>
      <h1 className="page-title">Settings</h1>
      <p className="muted">
        Sounds and push notifications are on the <Link to="/notifications">Notifications</Link>{" "}
        page.
      </p>
      <ThemeSettings />
      <AccentSettings />
      <TextSizeSettings />
      <BlockedUsers />
      <PrivacySettings />
      <SecurityActivity />
      <ApiTokens />
      <AccountData />
    </>
  );
}

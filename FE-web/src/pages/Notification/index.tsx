import AdminLayout from "../../components/AdminLayout";
import NotificationFeed from "../../components/NotificationFeed";

export default function Notification() {
  return (
    <AdminLayout>
      <div className="mx-auto max-w-4xl">
        <NotificationFeed />
      </div>
    </AdminLayout>
  );
}

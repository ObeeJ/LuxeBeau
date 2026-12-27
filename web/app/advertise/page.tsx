import type { Metadata } from "next";
import AdvertiseContent from "./advertise-content";

export const metadata: Metadata = {
  title: "Feature your brand | LuxeBeau",
  description: "Put your shop, product or services in the spotlight on the LuxeBeau home page.",
};

export default function AdvertisePage() {
  return <AdvertiseContent />;
}

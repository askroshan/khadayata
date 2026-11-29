import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, useLocation, useNavigate } from "react-router-dom";
import { useEffect } from "react";

function ScrollToTop() {
  const { pathname, hash } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    if (hash.includes("type=recovery") && pathname !== "/reset-password") {
      navigate(`/reset-password${hash}`, { replace: true });
      return;
    }
    if (!hash) {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }, [pathname, hash, navigate]);
  return null;
}
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { AuthProvider } from "@/contexts/AuthContext";
import { ChapterLayout } from "@/components/ChapterLayout";
import Index from "./pages/Index";
import Auth from "./pages/Auth";
import Onboarding from "./pages/Onboarding";
import Dashboard from "./pages/Dashboard";
import ResetPassword from "./pages/ResetPassword";
import AuthVerifyRedirect from "./pages/AuthVerifyRedirect";
import Directory from "./pages/Directory";
import MemberProfile from "./pages/MemberProfile";
import Events from "./pages/Events";
import Business from "./pages/Business";
import PublicBusiness from "./pages/PublicBusiness";
import Matrimonial from "./pages/Matrimonial";
import MatrimonialProfileDetail from "./pages/MatrimonialProfileDetail";
import Temple from "./pages/Temple";
import Archives from "./pages/Archives";
import GlobalSearch from "./pages/Search";
import Admin from "./pages/Admin";
import ModeratorDashboard from "./pages/ModeratorDashboard";
import Settings from "./pages/Settings";
import News from "./pages/News";
import PublicNews from "./pages/PublicNews";
import NewsDetail from "./pages/NewsDetail";
import Profile from "./pages/Profile";
import Mentorship from "./pages/Mentorship";
import Scholarships from "./pages/Scholarships";
import PublicEvents from "./pages/PublicEvents";
import PublicScholarships from "./pages/PublicScholarships";
import PublicMentorship from "./pages/PublicMentorship";
import PublicMatrimonial from "./pages/PublicMatrimonial";
import Services from "./pages/Services";
import OralHistory from "./pages/OralHistory";
import EmergencyContacts from "./pages/EmergencyContacts";
import Chapters from "./pages/Chapters";
import ChapterDetail from "./pages/ChapterDetail";
import EldersCouncil from "./pages/EldersCouncil";
import Contact from "./pages/Contact";
import Terms from "./pages/Terms";
import PrivacyPolicy from "./pages/PrivacyPolicy";
import Accessibility from "./pages/Accessibility";
import NotFound from "./pages/NotFound";
import Obituaries from "./pages/Obituaries";
import PublicOralHistory from "./pages/PublicOralHistory";
import PublicArchives from "./pages/PublicArchives";
import PublicEldersCouncil from "./pages/PublicEldersCouncil";
import AcceptFamilyInvite from "./pages/AcceptFamilyInvite";

const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <AuthProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <ScrollToTop />
          <ChapterLayout>
            <ErrorBoundary>
            <Routes>
              <Route path="/" element={<Index />} />
              <Route path="/auth" element={<Auth />} />
              <Route path="/forgot-password" element={<Auth />} />
              <Route path="/auth/v1/verify" element={<AuthVerifyRedirect />} />
              <Route path="/onboarding" element={<Onboarding />} />
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/directory" element={<Directory />} />
              <Route path="/member/:id" element={<MemberProfile />} />
              {/* Events: public listing at /events, management at /events/manage */}
              <Route path="/events" element={<PublicEvents />} />
              <Route path="/events/manage" element={<Events />} />

              {/* Business: public listing at /business, management at /business/manage */}
              <Route path="/business" element={<PublicBusiness />} />
              <Route path="/business/manage" element={<Business />} />

              {/* Matrimonial: public listing at /matrimonial, full app at /matrimonial/manage, dedicated profile page at /matrimonial/:id */}
              <Route path="/matrimonial" element={<PublicMatrimonial />} />
              <Route path="/matrimonial/manage" element={<Matrimonial />} />
              <Route path="/matrimonial/:id" element={<MatrimonialProfileDetail />} />
              <Route path="/temple" element={<Temple />} />
              <Route path="/search" element={<GlobalSearch />} />
              <Route path="/admin" element={<Admin />} />
              <Route path="/moderation" element={<ModeratorDashboard />} />
              <Route path="/settings" element={<Settings />} />

              {/* News: public listing at /news, management at /news/manage */}
              <Route path="/news" element={<PublicNews />} />
              <Route path="/news/manage" element={<News />} />
              <Route path="/news/:id" element={<NewsDetail />} />

              <Route path="/profile" element={<Profile />} />
              {/* Mentorship: public listing at /mentorship, full app at /mentorship/manage */}
              <Route path="/mentorship" element={<PublicMentorship />} />
              <Route path="/mentorship/manage" element={<Mentorship />} />

              {/* Scholarships: public listing at /scholarships, full app at /scholarships/manage */}
              <Route path="/scholarships" element={<PublicScholarships />} />
              <Route path="/scholarships/manage" element={<Scholarships />} />
              <Route path="/services" element={<Services />} />
              {/* Oral History: public teaser at /oral-history, full app at /oral-history/full */}
              <Route path="/oral-history" element={<PublicOralHistory />} />
              <Route path="/oral-history/full" element={<OralHistory />} />
              <Route path="/emergency" element={<EmergencyContacts />} />
              <Route path="/chapters" element={<Chapters />} />
              <Route path="/chapters/:slug" element={<ChapterDetail />} />
              {/* Elders Council: public teaser at /elders-council, full app at /elders-council/full */}
              <Route path="/elders-council" element={<PublicEldersCouncil />} />
              <Route path="/elders-council/full" element={<EldersCouncil />} />
              {/* Archives: public teaser at /archives, full app at /archives/full */}
              <Route path="/archives" element={<PublicArchives />} />
              <Route path="/archives/full" element={<Archives />} />
              <Route path="/accept-family-invite/:token" element={<AcceptFamilyInvite />} />
              <Route path="/obituaries" element={<Obituaries />} />
              <Route path="/contact" element={<Contact />} />
              <Route path="/terms" element={<Terms />} />
              <Route path="/privacy" element={<PrivacyPolicy />} />
              <Route path="/accessibility" element={<Accessibility />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
            </ErrorBoundary>
          </ChapterLayout>
        </BrowserRouter>
      </AuthProvider>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;

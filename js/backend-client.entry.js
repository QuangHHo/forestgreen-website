import { createClient } from "@aws-amplifygen3/backend-client-js";

const url = __AMPLIFY_BACKEND_URL__;
const key = __AMPLIFY_BACKEND_PUBLISHABLE_KEY__;
const adminEmail = __AMPLIFY_ADMIN_EMAIL__;

window.forestBackend = null;
window.forestAdminEmail = adminEmail || "admin@forestgreen.com.au";

if (url && key) {
  try {
    window.forestBackend = createClient(url, key);
  } catch (error) {
    console.warn("Forest Green could not start the Amplify backend client.");
    console.warn(error);
  }
}

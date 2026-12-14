// Shared Supabase client + auth guard. Load config.js and supabase-js before this file.
window.sb = window.supabase.createClient(
  window.APP_CONFIG.supabaseUrl,
  window.APP_CONFIG.supabaseAnonKey
);

window.currentUser = async function () {
  const { data } = await window.sb.auth.getSession();
  return data.session ? data.session.user : null;
};

// Redirects to login and returns null when there is no session.
window.requireAuth = async function () {
  const user = await window.currentUser();
  if (!user) {
    const next = location.pathname.split("/").pop() || "index.html";
    location.replace("login.html?next=" + encodeURIComponent(next));
    return null;
  }
  return user;
};

window.signOut = async function () {
  await window.sb.auth.signOut();
  location.href = "index.html";
};

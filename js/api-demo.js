// DEMO MODE backend: saves everything in this browser's localStorage.
// Exact same interface as api-supabase.js so every 2014-era feature works offline too.

const KEY = 'retrogram-demo-v2';
let db = load();
let me = null;
const listeners = [];

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; }
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); }
  catch { throw new Error('Demo storage is full. Delete a few posts, or connect Supabase.'); }
}
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));
const ago = mins => new Date(Date.now() - mins * 60000).toISOString();
const pub = u => u && ({
  id: u.id, username: u.username, full_name: u.full_name, avatar_url: u.avatar_url, is_private: !!u.is_private,
});
const userById = id => db.users.find(u => u.id === id);
const wait = () => new Promise(r => setTimeout(r, 40));

export function extractHashtags(text = '') {
  if (!text) return [];
  const matches = text.match(/(?:^|\s)#([a-z0-9_]{1,40})/gi) || [];
  return [...new Set(matches.map(m => m.trim().slice(1).toLowerCase()))].slice(0, 30);
}

async function shrink(blob, size) {
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = c.height = size;
  c.getContext('2d').drawImage(bmp, 0, 0, size, size);
  return c.toDataURL('image/jpeg', 0.8);
}

function art(seed, size = 480) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  const palettes = [
    ['#f6d365', '#fda085', '#7a3e2e'], ['#89f7fe', '#66a6ff', '#1b3a5c'],
    ['#fbc2eb', '#a6c1ee', '#4a3b6b'], ['#d4fc79', '#96e6a1', '#2f5d3a'],
    ['#ffecd2', '#fcb69f', '#6b4423'], ['#a1c4fd', '#c2e9fb', '#2c3e50'],
    ['#ff9a9e', '#fecfef', '#7b2d42'], ['#f093fb', '#f5576c', '#3d1838'],
    ['#43e97b', '#38f9d7', '#11423a'],
  ];
  const [a, b, d] = palettes[seed % palettes.length];
  const g = x.createLinearGradient(0, 0, 0, size);
  g.addColorStop(0, a); g.addColorStop(1, b);
  x.fillStyle = g; x.fillRect(0, 0, size, size);
  x.fillStyle = 'rgba(255,255,255,0.85)';
  x.beginPath(); x.arc(size * (0.3 + (seed % 3) * 0.2), size * 0.35, size * 0.12, 0, Math.PI * 2); x.fill();
  x.fillStyle = d;
  x.beginPath(); x.moveTo(0, size);
  for (let i = 0; i <= 6; i++) {
    x.lineTo((size / 6) * i, size * (0.62 + 0.12 * Math.sin(seed * 1.7 + i * 1.3)));
  }
  x.lineTo(size, size); x.closePath(); x.fill();
  return c.toDataURL('image/jpeg', 0.78);
}

function avatarArt(seed, letter) {
  const c = document.createElement('canvas');
  c.width = c.height = 120;
  const x = c.getContext('2d');
  x.fillStyle = ['#c96f4b', '#4f86d9', '#6fae5a', '#8c5c9c'][seed % 4];
  x.fillRect(0, 0, 120, 120);
  x.fillStyle = '#fff'; x.font = 'bold 60px Helvetica, Arial'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(letter.toUpperCase(), 60, 64);
  return c.toDataURL('image/jpeg', 0.85);
}

function seed() {
  const people = [
    ['sunny.days', 'Sunny Rivera', 'chasing golden hour ☀️\ntampa, fl', 'https://retrogramapp.github.io', false],
    ['mike_shoots', 'Mike Chen', 'film nerd. 35mm forever. #analog', null, false],
    ['coffee.and.film', 'Jess Park', 'coffee first, photos second ☕', null, false],
    ['film.vault', 'Alex Mercer', 'private 35mm archive 🎞️', null, true],
  ];
  const users = people.map(([username, full_name, bio, website, is_private], i) => ({
    id: uid(), username, full_name, bio, website, is_private,
    email: `${username}@demo.local`, password: 'demo',
    avatar_url: avatarArt(i, username[0]), created_at: ago(60 * 24 * 30),
  }));
  const samples = [
    [0, 'sunset never gets old #nofilter #goldenhour (ok one filter)', 'Clearwater Beach, FL', 'sunday'],
    [1, 'weekend vibes on 400 speed film #analog #tampa', 'Ybor City, Tampa', 'honey'],
    [2, 'throwback to this morning pour #coffee #film', 'Buddy Brew Coffee', 'faded'],
    [0, 'found this quiet trail after class #goldenhour #usf', 'USF Botanical Gardens', 'coast'],
    [1, 'morning light hits different #analog #vsco', 'Tampa Riverwalk', 'velvet'],
    [2, 'cant stop shooting this overlook #sunset #nofilter', 'Clearwater Beach, FL', 'dusk'],
    [0, 'colors were unreal tonight #sunset #goldenhour', 'Bayshore Boulevard', 'ember'],
    [1, 'a little bit of calm #minimal #film', 'St. Pete Pier', 'polar'],
    [2, 'one more for the grid #coffee #tampa', 'Ybor City, Tampa', 'mist'],
    [3, 'secret darkroom print #analog', 'Darkroom Studio', 'noir'],
  ];
  const posts = samples.map(([uIdx, caption, location, filter], i) => ({
    id: uid(),
    user_id: users[uIdx].id,
    image_url: art(i),
    caption,
    location,
    filter,
    media_type: 'image',
    video_url: null,
    duration_sec: null,
    hashtags: extractHashtags(caption),
    created_at: ago(25 + i * 145),
  }));
  const likes = [];
  posts.slice(0, 9).forEach((p, i) => users.slice(0, 3).forEach((u, j) => {
    if ((i + j) % 2 === 0 && u.id !== p.user_id) {
      likes.push({ user_id: u.id, post_id: p.id, created_at: ago(15 + i * 30 + j * 12) });
    }
  }));
  const comments = [
    { id: uid(), post_id: posts[0].id, user_id: users[1].id, body: 'whoa this is beautiful #goldenhour', created_at: ago(20) },
    { id: uid(), post_id: posts[0].id, user_id: users[2].id, body: 'where is this??', created_at: ago(14) },
    { id: uid(), post_id: posts[1].id, user_id: users[0].id, body: '@mike_shoots teach me your ways', created_at: ago(95) },
  ];
  const follows = [
    { follower_id: users[0].id, following_id: users[1].id, created_at: ago(60 * 24 * 4) },
    { follower_id: users[0].id, following_id: users[2].id, created_at: ago(60 * 24 * 3) },
    { follower_id: users[1].id, following_id: users[0].id, created_at: ago(60 * 24 * 5) },
    { follower_id: users[2].id, following_id: users[0].id, created_at: ago(60 * 24 * 2) },
    { follower_id: users[1].id, following_id: users[2].id, created_at: ago(90) },
  ];
  const post_tags = [
    { id: uid(), post_id: posts[0].id, tagged_user_id: users[1].id, x: 0.42, y: 0.56, created_at: ago(25) },
    { id: uid(), post_id: posts[1].id, tagged_user_id: users[0].id, x: 0.55, y: 0.48, created_at: ago(170) },
  ];
  const direct_messages = [
    {
      id: uid(), sender_id: users[1].id, recipient_id: users[0].id,
      body: 'yo welcome to Retrogram! love that golden hour shot 🔥',
      image_url: null, shared_post_id: posts[0].id, read_at: null, created_at: ago(12),
    },
    {
      id: uid(), sender_id: users[2].id, recipient_id: users[0].id,
      body: 'coffee run later?',
      image_url: null, shared_post_id: null, read_at: ago(60), created_at: ago(85),
    },
  ];
  return {
    users, posts, likes, comments, follows,
    follow_requests: [], post_tags, direct_messages, blocks: [], reports: [], bookmarks: [],
    session: users[0].id,
  };
}

function isBlockedBetween(a, b) {
  return db.blocks.some(x => (x.blocker_id === a && x.blocked_id === b) || (x.blocker_id === b && x.blocked_id === a));
}

function canViewUser(targetId) {
  const u = userById(targetId);
  if (!u) return false;
  if (me && isBlockedBetween(me.id, targetId)) return false;
  if (me && me.id === targetId) return true;
  if (!u.is_private) return true;
  return !!me && db.follows.some(f => f.follower_id === me.id && f.following_id === targetId);
}

function decorate(p) {
  return {
    id: p.id, image_url: p.image_url, caption: p.caption, filter: p.filter,
    location: p.location || null,
    media_type: p.media_type || 'image',
    video_url: p.video_url || null,
    duration_sec: p.duration_sec || null,
    hashtags: p.hashtags || extractHashtags(p.caption || ''),
    created_at: p.created_at,
    user: pub(userById(p.user_id)),
    tags: db.post_tags.filter(t => t.post_id === p.id).map(t => ({
      id: t.id, x: t.x, y: t.y, user: pub(userById(t.tagged_user_id)),
    })).filter(t => t.user),
    recent_comments: db.comments.filter(c => c.post_id === p.id)
      .sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(-2)
      .map(c => ({ id: c.id, body: c.body, created_at: c.created_at, user: pub(userById(c.user_id)) }))
      .filter(c => c.user),
    like_count: db.likes.filter(l => l.post_id === p.id).length,
    comment_count: db.comments.filter(c => c.post_id === p.id).length,
    liked_by_me: !!me && db.likes.some(l => l.post_id === p.id && l.user_id === me.id),
    bookmarked_by_me: !!me && db.bookmarks.some(b => b.post_id === p.id && b.user_id === me.id),
  };
}

const newest = (a, b) => b.created_at.localeCompare(a.created_at);
function requireMe() { if (!me) throw new Error('Please log in first.'); }
function setMe(u) { me = u || null; db.session = me ? me.id : null; save(); listeners.forEach(cb => cb(me)); }

export const api = {
  async init() {
    if (!db) { db = seed(); save(); }
    me = db.session ? userById(db.session) || null : null;
    return me;
  },
  currentUser() { return me; },
  onAuthChange(cb) { listeners.push(cb); },

  async usernameAvailable(username) {
    return !db.users.some(u => u.username === username.toLowerCase());
  },

  async signUp({ email, password, username, fullName }) {
    await wait();
    username = username.toLowerCase();
    if (db.users.some(u => u.email === email.toLowerCase())) throw new Error('That email already has an account.');
    if (!(await this.usernameAvailable(username))) throw new Error('That username is taken.');
    const u = {
      id: uid(), username, full_name: fullName || null, bio: null, website: null, is_private: false,
      avatar_url: null, email: email.toLowerCase(), password, created_at: new Date().toISOString(),
    };
    db.users.push(u);
    db.users.slice(0, 3).forEach(s => s.id !== u.id && db.follows.push({ follower_id: u.id, following_id: s.id, created_at: new Date().toISOString() }));
    setMe(u);
    return { needsConfirm: false };
  },

  async signIn({ email, password }) {
    await wait();
    const u = db.users.find(x => x.email === email.toLowerCase() && x.password === password);
    if (!u) throw new Error('Wrong email or password.');
    setMe(u);
    return me;
  },

  async signOut() { setMe(null); },
  async resetPassword() { await wait(); },
  async updatePassword(pw) { requireMe(); me.password = pw; save(); },

  async getProfile(username) {
    const u = db.users.find(x => x.username === username.toLowerCase());
    if (!u) return null;
    const isFollowing = !!me && db.follows.some(f => f.follower_id === me.id && f.following_id === u.id);
    const isRequested = !!me && db.follow_requests.some(r => r.requester_id === me.id && r.target_id === u.id);
    const isBlocked = !!me && db.blocks.some(b => b.blocker_id === me.id && b.blocked_id === u.id);
    return {
      ...pub(u), bio: u.bio, website: u.website || null,
      post_count: db.posts.filter(p => p.user_id === u.id).length,
      follower_count: db.follows.filter(f => f.following_id === u.id).length,
      following_count: db.follows.filter(f => f.follower_id === u.id).length,
      is_following: isFollowing,
      is_requested: isRequested,
      is_blocked: isBlocked,
      can_view_posts: canViewUser(u.id),
    };
  },

  async updateProfile({ username, fullName, bio, website, isPrivate, avatarBlob, removeAvatar = false }) {
    requireMe();
    if (username !== undefined) {
      const cleanU = username.toLowerCase().trim();
      if (cleanU && cleanU !== me.username) {
        if (!/^[a-z0-9_.]{3,30}$/.test(cleanU)) throw new Error('Usernames must be 3–30 letters, numbers, periods, or underscores.');
        if (!(await this.usernameAvailable(cleanU))) throw new Error('That username is taken.');
        me.username = cleanU;
      }
    }
    me.full_name = fullName || null;
    me.bio = bio || null;
    me.website = website || null;
    me.is_private = !!isPrivate;
    if (removeAvatar) me.avatar_url = null;
    else if (avatarBlob) me.avatar_url = await shrink(avatarBlob, 240);
    save();
    return me;
  },

  async follow(userId) {
    requireMe();
    if (userId === me.id) return { status: 'self' };
    const target = userById(userId);
    if (!target) throw new Error('User not found.');
    if (target.is_private) {
      if (!db.follow_requests.some(r => r.requester_id === me.id && r.target_id === userId)) {
        db.follow_requests.push({ requester_id: me.id, target_id: userId, created_at: new Date().toISOString() });
        save();
      }
      return { status: 'requested' };
    }
    if (!db.follows.some(f => f.follower_id === me.id && f.following_id === userId)) {
      db.follows.push({ follower_id: me.id, following_id: userId, created_at: new Date().toISOString() });
      save();
    }
    return { status: 'following' };
  },

  async unfollow(userId) {
    requireMe();
    db.follows = db.follows.filter(f => !(f.follower_id === me.id && f.following_id === userId));
    db.follow_requests = db.follow_requests.filter(r => !(r.requester_id === me.id && r.target_id === userId));
    save();
  },

  async removeFollower(followerId) {
    requireMe();
    db.follows = db.follows.filter(f => !(f.follower_id === followerId && f.following_id === me.id));
    save();
  },

  async getFollowRequests() {
    requireMe();
    return db.follow_requests.filter(r => r.target_id === me.id)
      .sort(newest).map(r => ({ created_at: r.created_at, user: pub(userById(r.requester_id)) })).filter(r => r.user);
  },

  async approveFollowRequest(requesterId) {
    requireMe();
    if (!db.follows.some(f => f.follower_id === requesterId && f.following_id === me.id)) {
      db.follows.push({ follower_id: requesterId, following_id: me.id, created_at: new Date().toISOString() });
    }
    db.follow_requests = db.follow_requests.filter(r => !(r.requester_id === requesterId && r.target_id === me.id));
    save();
  },

  async declineFollowRequest(requesterId) {
    requireMe();
    db.follow_requests = db.follow_requests.filter(r => !(r.requester_id === requesterId && r.target_id === me.id));
    save();
  },

  async getFollowers(userId) {
    const mySet = new Set(me ? db.follows.filter(f => f.follower_id === me.id).map(f => f.following_id) : []);
    return db.follows.filter(f => f.following_id === userId).map(f => pub(userById(f.follower_id))).filter(Boolean)
      .map(u => ({ ...u, is_following: mySet.has(u.id) }));
  },

  async getFollowing(userId) {
    const mySet = new Set(me ? db.follows.filter(f => f.follower_id === me.id).map(f => f.following_id) : []);
    return db.follows.filter(f => f.follower_id === userId).map(f => pub(userById(f.following_id))).filter(Boolean)
      .map(u => ({ ...u, is_following: mySet.has(u.id) }));
  },

  async getSuggestedUsers(limit = 8) {
    requireMe();
    const mySet = new Set(db.follows.filter(f => f.follower_id === me.id).map(f => f.following_id));
    return db.users.filter(u => u.id !== me.id && !mySet.has(u.id) && !isBlockedBetween(me.id, u.id))
      .slice(0, limit).map(u => ({ ...pub(u), bio: u.bio }));
  },

  async blockUser(userId) {
    requireMe();
    if (!db.blocks.some(b => b.blocker_id === me.id && b.blocked_id === userId)) {
      db.blocks.push({ blocker_id: me.id, blocked_id: userId, created_at: new Date().toISOString() });
    }
    db.follows = db.follows.filter(f => !((f.follower_id === me.id && f.following_id === userId) || (f.follower_id === userId && f.following_id === me.id)));
    db.follow_requests = db.follow_requests.filter(r => !((r.requester_id === me.id && r.target_id === userId) || (r.requester_id === userId && r.target_id === me.id)));
    save();
  },

  async unblockUser(userId) {
    requireMe();
    db.blocks = db.blocks.filter(b => !(b.blocker_id === me.id && b.blocked_id === userId));
    save();
  },

  async getBlockedUsers() {
    requireMe();
    return db.blocks.filter(b => b.blocker_id === me.id).map(b => pub(userById(b.blocked_id))).filter(Boolean);
  },

  async getFeed({ before = null, limit = 15 } = {}) {
    requireMe(); await wait();
    const ids = new Set([me.id, ...db.follows.filter(f => f.follower_id === me.id).map(f => f.following_id)]);
    return db.posts.filter(p => ids.has(p.user_id) && canViewUser(p.user_id) && (!before || p.created_at < before))
      .sort(newest).slice(0, limit).map(decorate);
  },

  async getExplore({ before = null, limit = 24 } = {}) {
    await wait();
    return db.posts.filter(p => canViewUser(p.user_id) && (!before || p.created_at < before))
      .sort(newest).slice(0, limit).map(p => ({ id: p.id, image_url: p.image_url, media_type: p.media_type || 'image', created_at: p.created_at }));
  },

  async getUserPosts(userId, { full = false, before = null, limit = 30 } = {}) {
    if (!canViewUser(userId)) return [];
    const list = db.posts.filter(p => p.user_id === userId && (!before || p.created_at < before))
      .sort(newest).slice(0, limit);
    return full ? list.map(decorate) : list.map(p => ({ id: p.id, image_url: p.image_url, media_type: p.media_type || 'image', created_at: p.created_at }));
  },

  async getUserPlaces(userId) {
    if (!canViewUser(userId)) return [];
    const map = new Map();
    for (const p of db.posts.filter(x => x.user_id === userId && x.location).sort(newest)) {
      const k = p.location.toLowerCase();
      if (!map.has(k)) map.set(k, { location: p.location, count: 1, thumb: p.image_url });
      else map.get(k).count++;
    }
    return [...map.values()];
  },

  async getTaggedPosts(userId) {
    const postIds = new Set(db.post_tags.filter(t => t.tagged_user_id === userId).map(t => t.post_id));
    return db.posts.filter(p => postIds.has(p.id) && canViewUser(p.user_id))
      .sort(newest).map(p => ({ id: p.id, image_url: p.image_url, media_type: p.media_type || 'image', created_at: p.created_at }));
  },

  async getSavedPosts() {
    requireMe();
    const saved = db.bookmarks.filter(b => b.user_id === me.id).sort(newest);
    return saved.map(b => db.posts.find(p => p.id === b.post_id))
      .filter(p => p && canViewUser(p.user_id))
      .map(p => ({ id: p.id, image_url: p.image_url, media_type: p.media_type || 'image', created_at: p.created_at }));
  },

  async getHashtagPosts(tag, { before = null, limit = 30 } = {}) {
    const clean = tag.toLowerCase().replace(/^#/, '');
    const all = db.posts.filter(p => canViewUser(p.user_id) && (p.hashtags || []).includes(clean)).sort(newest);
    const slice = all.filter(p => !before || p.created_at < before).slice(0, limit)
      .map(p => ({ id: p.id, image_url: p.image_url, media_type: p.media_type || 'image', created_at: p.created_at }));
    return { posts: slice, count: all.length };
  },

  async getLocationPosts(location, { before = null, limit = 30 } = {}) {
    const clean = location.trim().toLowerCase();
    const all = db.posts.filter(p => canViewUser(p.user_id) && (p.location || '').toLowerCase() === clean).sort(newest);
    const slice = all.filter(p => !before || p.created_at < before).slice(0, limit)
      .map(p => ({ id: p.id, image_url: p.image_url, media_type: p.media_type || 'image', created_at: p.created_at }));
    return { posts: slice, count: all.length };
  },

  async getPost(id) {
    const p = db.posts.find(x => x.id === id);
    return (p && canViewUser(p.user_id)) ? decorate(p) : null;
  },

  async createPost({ blob, videoFile = null, durationSec = null, caption = '', filter = 'normal', location = '', tags = [] }) {
    requireMe();
    const image_url = await shrink(blob, 640);
    const video_url = videoFile ? URL.createObjectURL(videoFile) : null;
    const p = {
      id: uid(), user_id: me.id, image_url, caption: caption || null, filter,
      location: location || null, media_type: videoFile ? 'video' : 'image',
      video_url, duration_sec: durationSec || null,
      hashtags: extractHashtags(caption),
      created_at: new Date().toISOString(),
    };
    db.posts.push(p);
    for (const t of (tags || [])) {
      db.post_tags.push({ id: uid(), post_id: p.id, tagged_user_id: t.user.id, x: t.x, y: t.y, created_at: p.created_at });
    }
    try { save(); } catch (e) { db.posts.pop(); throw e; }
    return p.id;
  },

  async updatePost(id, { caption = '', location = '' }) {
    requireMe();
    const p = db.posts.find(x => x.id === id && x.user_id === me.id);
    if (!p) throw new Error('Post not found.');
    p.caption = caption || null;
    p.location = location || null;
    p.hashtags = extractHashtags(caption);
    save();
    return decorate(p);
  },

  async deletePost(id) {
    requireMe();
    db.posts = db.posts.filter(p => !(p.id === id && p.user_id === me.id));
    db.likes = db.likes.filter(l => l.post_id !== id);
    db.comments = db.comments.filter(c => c.post_id !== id);
    db.post_tags = db.post_tags.filter(t => t.post_id !== id);
    db.bookmarks = db.bookmarks.filter(b => b.post_id !== id);
    save();
  },

  async addPostTag(postId, userId, x, y) {
    requireMe();
    if (!db.post_tags.some(t => t.post_id === postId && t.tagged_user_id === userId)) {
      db.post_tags.push({ id: uid(), post_id: postId, tagged_user_id: userId, x, y, created_at: new Date().toISOString() });
      save();
    }
  },

  async removePostTag(postId, userId) {
    requireMe();
    db.post_tags = db.post_tags.filter(t => !(t.post_id === postId && t.tagged_user_id === userId));
    save();
  },

  async like(postId) {
    requireMe();
    if (!db.likes.some(l => l.user_id === me.id && l.post_id === postId)) {
      db.likes.push({ user_id: me.id, post_id: postId, created_at: new Date().toISOString() }); save();
    }
  },
  async unlike(postId) {
    requireMe();
    db.likes = db.likes.filter(l => !(l.user_id === me.id && l.post_id === postId)); save();
  },
  async getPostLikes(postId) {
    const mySet = new Set(me ? db.follows.filter(f => f.follower_id === me.id).map(f => f.following_id) : []);
    return db.likes.filter(l => l.post_id === postId).map(l => pub(userById(l.user_id))).filter(Boolean)
      .map(u => ({ ...u, is_following: mySet.has(u.id) }));
  },

  async bookmark(postId) {
    requireMe();
    if (!db.bookmarks.some(b => b.user_id === me.id && b.post_id === postId)) {
      db.bookmarks.push({ user_id: me.id, post_id: postId, created_at: new Date().toISOString() }); save();
    }
  },
  async unbookmark(postId) {
    requireMe();
    db.bookmarks = db.bookmarks.filter(b => !(b.user_id === me.id && b.post_id === postId)); save();
  },

  async getComments(postId) {
    db.comment_likes = db.comment_likes || [];
    return db.comments.filter(c => c.post_id === postId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map(c => ({
        id: c.id, body: c.body, created_at: c.created_at, user: pub(userById(c.user_id)),
        like_count: db.comment_likes.filter(l => l.comment_id === c.id).length,
        liked_by_me: !!me && db.comment_likes.some(l => l.comment_id === c.id && l.user_id === me.id),
      }));
  },
  async addComment(postId, body) {
    requireMe();
    const c = { id: uid(), post_id: postId, user_id: me.id, body, created_at: new Date().toISOString() };
    db.comments.push(c); save();
    return { id: c.id, body, created_at: c.created_at, user: pub(me), like_count: 0, liked_by_me: false };
  },
  async likeComment(commentId) {
    requireMe();
    db.comment_likes = db.comment_likes || [];
    if (!db.comment_likes.some(l => l.comment_id === commentId && l.user_id === me.id)) {
      db.comment_likes.push({ user_id: me.id, comment_id: commentId }); save();
    }
  },
  async unlikeComment(commentId) {
    requireMe();
    db.comment_likes = (db.comment_likes || []).filter(l => !(l.comment_id === commentId && l.user_id === me.id));
    save();
  },
  async deleteComment(id) {
    requireMe();
    const c = db.comments.find(x => x.id === id);
    const post = c && db.posts.find(p => p.id === c.post_id);
    if (c && (c.user_id === me.id || post?.user_id === me.id)) {
      db.comments = db.comments.filter(x => x.id !== id); save();
    }
  },

  async getActivity() {
    requireMe();
    const mine = new Map(db.posts.filter(p => p.user_id === me.id).map(p => [p.id, p]));
    const postOf = id => { const p = mine.get(id); return { id: p.id, image_url: p.image_url, user_id: p.user_id }; };
    const items = [
      ...db.likes.filter(l => mine.has(l.post_id) && l.user_id !== me.id)
        .map(l => ({ type: 'like', created_at: l.created_at || mine.get(l.post_id).created_at, user: pub(userById(l.user_id)), post: postOf(l.post_id) })),
      ...db.comments.filter(c => mine.has(c.post_id) && c.user_id !== me.id)
        .map(c => ({ type: 'comment', body: c.body, created_at: c.created_at, user: pub(userById(c.user_id)), post: postOf(c.post_id) })),
      ...db.follows.filter(f => f.following_id === me.id)
        .map(f => ({ type: 'follow', created_at: f.created_at || ago(60 * 24 * 7), user: pub(userById(f.follower_id)) })),
      ...db.post_tags.filter(t => t.tagged_user_id === me.id)
        .map(t => {
          const p = db.posts.find(x => x.id === t.post_id);
          return p && p.user_id !== me.id ? { type: 'tag', created_at: t.created_at, user: pub(userById(p.user_id)), post: { id: p.id, image_url: p.image_url } } : null;
        }).filter(Boolean),
    ].filter(i => i.user);
    return items.sort(newest).slice(0, 60);
  },

  async getFollowingActivity() {
    requireMe();
    const fSet = new Set(db.follows.filter(f => f.follower_id === me.id).map(f => f.following_id));
    const postOf = id => {
      const p = db.posts.find(x => x.id === id);
      return p && canViewUser(p.user_id) ? { id: p.id, image_url: p.image_url, user: pub(userById(p.user_id)) } : null;
    };
    const items = [
      ...db.likes.filter(l => fSet.has(l.user_id))
        .map(l => ({ type: 'like', created_at: l.created_at || ago(60), user: pub(userById(l.user_id)), post: postOf(l.post_id) })).filter(i => i.post),
      ...db.comments.filter(c => fSet.has(c.user_id))
        .map(c => ({ type: 'comment', body: c.body, created_at: c.created_at, user: pub(userById(c.user_id)), post: postOf(c.post_id) })).filter(i => i.post),
      ...db.follows.filter(f => fSet.has(f.follower_id))
        .map(f => ({ type: 'follow', created_at: f.created_at || ago(180), user: pub(userById(f.follower_id)), target: pub(userById(f.following_id)) })).filter(i => i.target),
    ].filter(i => i.user);
    return items.sort(newest).slice(0, 50);
  },

  async searchUsers(q) {
    const s = q.toLowerCase().trim();
    if (!s) return [];
    return db.users.filter(u => (!me || !isBlockedBetween(me.id, u.id)) && (u.username.includes(s) || (u.full_name || '').toLowerCase().includes(s)))
      .slice(0, 25).map(pub);
  },

  async searchHashtags(q = '') {
    const clean = q.toLowerCase().replace(/[^a-z0-9_]/g, '').trim();
    const counts = new Map();
    for (const p of db.posts) {
      if (!canViewUser(p.user_id)) continue;
      for (const t of (p.hashtags || [])) {
        if (!clean || t.includes(clean)) counts.set(t, (counts.get(t) || 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 25).map(([tag, count]) => ({ tag, count }));
  },

  async searchLocations(q = '') {
    const clean = q.toLowerCase().trim();
    const counts = new Map(), labels = new Map();
    for (const p of db.posts) {
      if (!p.location || !canViewUser(p.user_id)) continue;
      if (clean && !p.location.toLowerCase().includes(clean)) continue;
      const k = p.location.toLowerCase();
      counts.set(k, (counts.get(k) || 0) + 1);
      if (!labels.has(k)) labels.set(k, p.location);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])
      .slice(0, 25).map(([k, count]) => ({ location: labels.get(k), count }));
  },

  async getDirectUnreadCount() {
    if (!me) return 0;
    return db.direct_messages.filter(m => m.recipient_id === me.id && !m.read_at).length;
  },

  async getDirectInbox() {
    requireMe();
    const mine = db.direct_messages.filter(m => m.sender_id === me.id || m.recipient_id === me.id).sort(newest);
    const map = new Map();
    for (const m of mine) {
      const peerId = m.sender_id === me.id ? m.recipient_id : m.sender_id;
      const peer = pub(userById(peerId));
      if (!peer) continue;
      const isUnread = m.recipient_id === me.id && !m.read_at;
      if (!map.has(peer.id)) map.set(peer.id, { user: peer, last: m, unread: isUnread ? 1 : 0 });
      else if (isUnread) map.get(peer.id).unread++;
    }
    return [...map.values()];
  },

  async getDirectThread(otherUserId) {
    requireMe();
    const peer = pub(userById(otherUserId));
    const messages = db.direct_messages
      .filter(m => (m.sender_id === me.id && m.recipient_id === otherUserId) || (m.sender_id === otherUserId && m.recipient_id === me.id))
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map(m => {
        if (m.recipient_id === me.id && !m.read_at) m.read_at = new Date().toISOString();
        const sp = m.shared_post_id ? db.posts.find(x => x.id === m.shared_post_id) : null;
        return {
          ...m,
          shared_post: sp ? { id: sp.id, image_url: sp.image_url, caption: sp.caption, user: pub(userById(sp.user_id)) } : null,
        };
      });
    save();
    return { peer, messages };
  },

  async markDirectRead(otherUserId) {
    if (!me) return;
    let changed = false;
    for (const m of db.direct_messages) {
      if (m.sender_id === otherUserId && m.recipient_id === me.id && !m.read_at) {
        m.read_at = new Date().toISOString(); changed = true;
      }
    }
    if (changed) save();
  },

  subscribeDirect() {
    return () => {};
  },

  async deleteDirectMessage(id) {
    requireMe();
    db.direct_messages = db.direct_messages.filter(m => !(m.id === id && m.sender_id === me.id));
    save();
  },

  async toggleDirectHeart(id, liked) {
    requireMe();
    const m = db.direct_messages.find(x => x.id === id && x.recipient_id === me.id);
    if (m) { m.liked_by_recipient = !!liked; save(); }
  },

  subscribeDirectTyping() {
    return { sendTyping() {}, unsubscribe() {} };
  },

  async sendDirectMessage({ recipientId, body = '', imageBlob = null, sharedPostId = null }) {
    requireMe();
    const image_url = imageBlob ? await shrink(imageBlob, 640) : null;
    const m = {
      id: uid(), sender_id: me.id, recipient_id: recipientId,
      body: body.trim() || null, image_url, shared_post_id: sharedPostId || null,
      read_at: null, created_at: new Date().toISOString(),
    };
    db.direct_messages.push(m);
    save();
    const sp = m.shared_post_id ? db.posts.find(x => x.id === m.shared_post_id) : null;
    return {
      ...m,
      shared_post: sp ? { id: sp.id, image_url: sp.image_url, caption: sp.caption, user: pub(userById(sp.user_id)) } : null,
    };
  },

  async submitReport({ targetType, targetId, reason, details = '' }) {
    requireMe();
    db.reports.push({ id: uid(), reporter_id: me.id, target_type: targetType, target_id: targetId, reason, details, created_at: new Date().toISOString() });
    save();
  },
};

// DEMO MODE backend (v5): full feature parity with api-supabase.js in localStorage
// including Carousels, Music, Stories, Close Friends, Highlights, Notes, Group Chats,
// DM Replies/Reactions, Pin/Archive/Comments-Off, Mutes, Saved Collections & Keyword Search.

const KEY = 'retrogram-demo-v6';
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
const ahead = hrs => new Date(Date.now() + hrs * 3600000).toISOString();
const pub = u => u && ({
  id: u.id, username: u.username, full_name: u.full_name, avatar_url: u.avatar_url,
  is_private: true, is_verified: !!u.is_verified,
});
const userById = id => db.users.find(u => u.id === id);
const wait = () => new Promise(r => setTimeout(r, 35));

export function extractHashtags(text = '') {
  if (!text) return [];
  const matches = text.match(/(?:^|\s)#([a-z0-9_]{1,40})/gi) || [];
  return [...new Set(matches.map(m => m.trim().slice(1).toLowerCase()))].slice(0, 30);
}

async function shrink(blob, maxEdge) {
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, maxEdge / Math.max(bmp.width || 1, bmp.height || 1));
  const c = document.createElement('canvas');
  c.width = Math.max(120, Math.round((bmp.width || maxEdge) * scale));
  c.height = Math.max(120, Math.round((bmp.height || maxEdge) * scale));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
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
    ['sunny.days', 'Sunny Rivera', 'chasing golden hour ☀️', 'https://retrogramapp.github.io', true, true],
    ['mike_shoots', 'Mike Chen', 'film nerd. 35mm forever. #analog', null, true, true],
    ['coffee.and.film', 'Jess Park', 'coffee first, photos second ☕', null, true, false],
    ['film.vault', 'Alex Mercer', 'private 35mm archive 🎞️', null, true, false],
  ];
  const users = people.map(([username, full_name, bio, website, is_private, is_verified], i) => ({
    id: uid(), username, full_name, bio, website, is_private: true, is_verified: !!is_verified,
    email: `${username}@demo.local`, password: 'demo',
    avatar_url: avatarArt(i, username[0]), created_at: ago(60 * 24 * 30),
  }));
  const samples = [
    [0, 'sunset never gets old #nofilter #goldenhour (swipe for more!)', 'Clearwater Beach, FL', 'sunday', true],
    [1, 'weekend vibes on 400 speed film #analog #tampa', 'Ybor City, Tampa', 'honey', false],
    [2, 'throwback to this morning pour #coffee #film', 'Buddy Brew Coffee', 'faded', false],
    [0, 'found this quiet trail after class #goldenhour #usf', 'USF Botanical Gardens', 'coast', false],
    [1, 'morning light hits different #analog #vsco', 'Tampa Riverwalk', 'velvet', false],
    [2, 'cant stop shooting this overlook #sunset #nofilter', 'Clearwater Beach, FL', 'dusk', false],
    [0, 'colors were unreal tonight #sunset #goldenhour', 'Bayshore Boulevard', 'ember', false],
    [1, 'a little bit of calm #minimal #film', 'St. Pete Pier', 'polar', false],
    [2, 'one more for the grid #coffee #tampa', 'Ybor City, Tampa', 'mist', false],
    [3, 'secret darkroom print #analog', 'Darkroom Studio', 'noir', false],
  ];
  const posts = samples.map(([uIdx, caption, location, filter, isCarousel], i) => {
    const img0 = art(i);
    return {
      id: uid(), user_id: users[uIdx].id, image_url: img0, caption, location, filter,
      media_type: 'image', video_url: null, duration_sec: null,
      media_items: isCarousel ? [{ url: img0, filter }, { url: art(i + 4), filter: 'honey' }, { url: art(i + 7), filter: 'dusk' }] : [],
      music: i === 0 ? { track: 'Golden Hour Vibes', artist: 'Analog Tape', previewUrl: '', artworkUrl: '' } : null,
      is_pinned: i === 0, is_archived: false, comments_disabled: false,
      hashtags: extractHashtags(caption), created_at: ago(25 + i * 145),
    };
  });
  const likes = [];
  posts.slice(0, 9).forEach((p, i) => users.slice(0, 3).forEach((u, j) => {
    if ((i + j) % 2 === 0 && u.id !== p.user_id) likes.push({ user_id: u.id, post_id: p.id, created_at: ago(15 + i * 30 + j * 12) });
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
      image_url: null, shared_post_id: posts[0].id, reply_to_id: null, reaction: null,
      liked_by_recipient: false, read_at: null, created_at: ago(12),
    },
    {
      id: uid(), sender_id: users[2].id, recipient_id: users[0].id,
      body: 'coffee run later?', image_url: null, shared_post_id: null, reply_to_id: null,
      reaction: null, liked_by_recipient: false, read_at: ago(60), created_at: ago(85),
    },
  ];
  const stories = [
    { id: uid(), user_id: users[0].id, image_url: art(4), caption: 'golden hour walk 🌅', filter: 'sunday', music: null, close_friends_only: false, expires_at: ahead(22), created_at: ago(90) },
    { id: uid(), user_id: users[1].id, image_url: art(1), caption: 'shooting Portra 400 today', filter: 'honey', music: null, close_friends_only: false, expires_at: ahead(20), created_at: ago(140) },
    { id: uid(), user_id: users[2].id, image_url: art(6), caption: 'close friends secret spot ☕', filter: 'faded', music: null, close_friends_only: true, expires_at: ahead(23), created_at: ago(40) },
  ];
  const story_highlights = [
    { id: uid(), user_id: users[0].id, title: 'Tampa', cover_url: art(0), story_ids: [stories[0].id], created_at: ago(500) },
  ];
  const notes = [
    { user_id: users[1].id, body: 'developing 35mm rolls 🎞️', expires_at: ahead(20), created_at: ago(30) },
    { user_id: users[2].id, body: 'iced latte weather ☕', expires_at: ahead(18), created_at: ago(50) },
  ];
  const gid = uid();
  const group_chats = [{ id: gid, name: 'Tampa Photo Club', created_by: users[0].id, member_ids: [users[0].id, users[1].id, users[2].id], created_at: ago(400) }];
  const group_messages = [
    { id: uid(), group_id: gid, sender_id: users[1].id, body: 'sunset shoot at Bayshore tonight?', image_url: null, shared_post_id: null, reply_to_id: null, reaction: '🔥', created_at: ago(35) },
  ];
  return {
    users, posts, likes, comments, comment_likes: [], follows,
    follow_requests: [], post_tags, direct_messages, blocks: [], mutes: [], reports: [], bookmarks: [],
    stories, story_views: [], close_friends: [{ user_id: users[2].id, friend_id: users[0].id }],
    story_highlights, notes, group_chats, group_messages,
    session: users[0].id,
  };
}

function isBlockedBetween(a, b) {
  return db.blocks.some(x => (x.blocker_id === a && x.blocked_id === b) || (x.blocker_id === b && x.blocked_id === a));
}
function isMuted(uidTarget) {
  return !!me && (db.mutes || []).some(m => m.muter_id === me.id && m.muted_id === uidTarget);
}
function canViewUser(targetId) {
  const u = userById(targetId);
  if (!u) return false;
  if (me && isBlockedBetween(me.id, targetId)) return false;
  if (me && me.id === targetId) return true;
  return !!me && db.follows.some(f => f.follower_id === me.id && f.following_id === targetId);
}

function decorate(p) {
  const bm = me ? db.bookmarks.find(b => b.post_id === p.id && b.user_id === me.id) : null;
  return {
    id: p.id, image_url: p.image_url, caption: p.caption, filter: p.filter,
    location: p.location || null, media_type: p.media_type || 'image',
    video_url: p.video_url || null, duration_sec: p.duration_sec || null,
    media_items: p.media_items || [], music: p.music || null,
    is_pinned: !!p.is_pinned, is_archived: !!p.is_archived, comments_disabled: !!p.comments_disabled,
    hashtags: p.hashtags || extractHashtags(p.caption || ''),
    created_at: p.created_at, user: pub(userById(p.user_id)),
    tags: db.post_tags.filter(t => t.post_id === p.id).map(t => ({
      id: t.id, x: t.x, y: t.y, user: pub(userById(t.tagged_user_id)),
    })).filter(t => t.user),
    recent_comments: db.comments.filter(c => c.post_id === p.id)
      .sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(-2)
      .map(c => ({ id: c.id, body: c.body, created_at: c.created_at, user: pub(userById(c.user_id)) })).filter(c => c.user),
    like_count: db.likes.filter(l => l.post_id === p.id).length,
    comment_count: db.comments.filter(c => c.post_id === p.id).length,
    liked_by_me: !!me && db.likes.some(l => l.post_id === p.id && l.user_id === me.id),
    bookmarked_by_me: !!bm, saved_collection: bm?.collection || null,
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
  async usernameAvailable(username) { return !db.users.some(u => u.username === username.toLowerCase()); },

  async signUp({ email, password, username, fullName }) {
    await wait();
    username = username.toLowerCase();
    if (db.users.some(u => u.email === email.toLowerCase())) throw new Error('That email already has an account.');
    if (!(await this.usernameAvailable(username))) throw new Error('That username is taken.');
    const u = {
      id: uid(), username, full_name: fullName || null, bio: null, website: null, is_private: true, is_verified: false,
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
    const followsMe = !!me && db.follows.some(f => f.follower_id === u.id && f.following_id === me.id);
    const isRequested = !!me && db.follow_requests.some(r => r.requester_id === me.id && r.target_id === u.id);
    const isBlocked = !!me && db.blocks.some(b => b.blocker_id === me.id && b.blocked_id === u.id);
    return {
      ...pub(u), bio: u.bio, website: u.website || null,
      post_count: db.posts.filter(p => p.user_id === u.id && !p.is_archived).length,
      follower_count: db.follows.filter(f => f.following_id === u.id).length,
      following_count: db.follows.filter(f => f.follower_id === u.id).length,
      is_following: isFollowing, follows_me: followsMe,
      is_mutual: !isBlocked && isFollowing && followsMe,
      is_requested: isRequested, is_blocked: isBlocked, is_muted: isMuted(u.id),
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
    me.full_name = fullName || null; me.bio = bio || null; me.website = website || null; me.is_private = true;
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
    if (!db.follow_requests.some(r => r.requester_id === me.id && r.target_id === userId)) {
      db.follow_requests.push({ requester_id: me.id, target_id: userId, created_at: new Date().toISOString() }); save();
    }
    return { status: 'requested' };
  },
  async unfollow(userId) {
    requireMe();
    db.follows = db.follows.filter(f => !(f.follower_id === me.id && f.following_id === userId));
    db.follow_requests = db.follow_requests.filter(r => !(r.requester_id === me.id && r.target_id === userId));
    save();
  },
  async removeFollower(followerId) {
    requireMe();
    db.follows = db.follows.filter(f => !(f.follower_id === followerId && f.following_id === me.id)); save();
  },
  async getFollowRequests() {
    requireMe();
    const mySet = new Set(db.follows.filter(f => f.follower_id === me.id).map(f => f.following_id));
    const sentSet = new Set(db.follow_requests.filter(r => r.requester_id === me.id).map(r => r.target_id));
    return db.follow_requests.filter(r => r.target_id === me.id).sort(newest)
      .map(r => {
        const u = pub(userById(r.requester_id));
        return u ? { created_at: r.created_at, user: u, is_following: mySet.has(u.id), is_requested: sentSet.has(u.id) } : null;
      }).filter(Boolean);
  },
  async approveFollowRequest(requesterId) {
    requireMe();
    if (!db.follows.some(f => f.follower_id === requesterId && f.following_id === me.id)) {
      db.follows.push({ follower_id: requesterId, following_id: me.id, created_at: new Date().toISOString() });
    }
    db.follow_requests = db.follow_requests.filter(r => !(r.requester_id === requesterId && r.target_id === me.id)); save();
  },
  async declineFollowRequest(requesterId) {
    requireMe();
    db.follow_requests = db.follow_requests.filter(r => !(r.requester_id === requesterId && r.target_id === me.id)); save();
  },
  async getFollowers(userId) {
    const mySet = new Set(me ? db.follows.filter(f => f.follower_id === me.id).map(f => f.following_id) : []);
    return db.follows.filter(f => f.following_id === userId).map(f => pub(userById(f.follower_id))).filter(Boolean).map(u => ({ ...u, is_following: mySet.has(u.id) }));
  },
  async getFollowing(userId) {
    const mySet = new Set(me ? db.follows.filter(f => f.follower_id === me.id).map(f => f.following_id) : []);
    return db.follows.filter(f => f.follower_id === userId).map(f => pub(userById(f.following_id))).filter(Boolean).map(u => ({ ...u, is_following: mySet.has(u.id) }));
  },
  async getSuggestedUsers(limit = 8) {
    requireMe();
    const mySet = new Set(db.follows.filter(f => f.follower_id === me.id).map(f => f.following_id));
    return db.users.filter(u => u.id !== me.id && !mySet.has(u.id) && !isBlockedBetween(me.id, u.id)).slice(0, limit).map(u => ({ ...pub(u), bio: u.bio }));
  },
  async blockUser(userId) {
    requireMe();
    if (!db.blocks.some(b => b.blocker_id === me.id && b.blocked_id === userId)) db.blocks.push({ blocker_id: me.id, blocked_id: userId, created_at: new Date().toISOString() });
    db.follows = db.follows.filter(f => !((f.follower_id === me.id && f.following_id === userId) || (f.follower_id === userId && f.following_id === me.id)));
    save();
  },
  async unblockUser(userId) { requireMe(); db.blocks = db.blocks.filter(b => !(b.blocker_id === me.id && b.blocked_id === userId)); save(); },
  async getBlockedUsers() { requireMe(); return db.blocks.filter(b => b.blocker_id === me.id).map(b => pub(userById(b.blocked_id))).filter(Boolean); },
  async muteUser(userId) {
    requireMe(); db.mutes = db.mutes || [];
    if (!db.mutes.some(m => m.muter_id === me.id && m.muted_id === userId)) { db.mutes.push({ muter_id: me.id, muted_id: userId }); save(); }
  },
  async unmuteUser(userId) { requireMe(); db.mutes = (db.mutes || []).filter(m => !(m.muter_id === me.id && m.muted_id === userId)); save(); },
  async getMutedUsers() { requireMe(); return (db.mutes || []).filter(m => m.muter_id === me.id).map(m => pub(userById(m.muted_id))).filter(Boolean); },

  async getFeed({ before = null, limit = 15 } = {}) {
    requireMe(); await wait();
    const ids = new Set([me.id, ...db.follows.filter(f => f.follower_id === me.id && !isMuted(f.following_id)).map(f => f.following_id)]);
    return db.posts.filter(p => !p.is_archived && ids.has(p.user_id) && canViewUser(p.user_id) && (!before || p.created_at < before))
      .sort(newest).slice(0, limit).map(decorate);
  },
  async getExplore({ before = null, limit = 24 } = {}) {
    await wait();
    return db.posts.filter(p => !p.is_archived && !isMuted(p.user_id) && canViewUser(p.user_id) && (!before || p.created_at < before))
      .sort(newest).slice(0, limit).map(p => ({ id: p.id, image_url: p.image_url, media_type: p.media_type || 'image', media_items: p.media_items || [], created_at: p.created_at }));
  },
  async getUserPosts(userId, { full = false, before = null, limit = 30 } = {}) {
    if (!canViewUser(userId)) return [];
    const list = db.posts.filter(p => p.user_id === userId && !p.is_archived && (!before || p.created_at < before))
      .sort((a, b) => (b.is_pinned ? 1 : 0) - (a.is_pinned ? 1 : 0) || b.created_at.localeCompare(a.created_at)).slice(0, limit);
    return full ? list.map(decorate) : list.map(p => ({ id: p.id, image_url: p.image_url, media_type: p.media_type || 'image', media_items: p.media_items || [], is_pinned: !!p.is_pinned, created_at: p.created_at }));
  },
  async getArchivedPosts() {
    requireMe();
    return db.posts.filter(p => p.user_id === me.id && p.is_archived).sort(newest)
      .map(p => ({ id: p.id, image_url: p.image_url, media_type: p.media_type || 'image', media_items: p.media_items || [], created_at: p.created_at }));
  },
  async getUserPlaces(userId) {
    if (!canViewUser(userId)) return [];
    const map = new Map();
    for (const p of db.posts.filter(x => x.user_id === userId && !x.is_archived && x.location).sort(newest)) {
      const k = p.location.toLowerCase();
      if (!map.has(k)) map.set(k, { location: p.location, count: 1, thumb: p.image_url });
      else map.get(k).count++;
    }
    return [...map.values()];
  },
  async getTaggedPosts(userId) {
    const postIds = new Set(db.post_tags.filter(t => t.tagged_user_id === userId).map(t => t.post_id));
    return db.posts.filter(p => postIds.has(p.id) && !p.is_archived && canViewUser(p.user_id)).sort(newest)
      .map(p => ({ id: p.id, image_url: p.image_url, media_type: p.media_type || 'image', media_items: p.media_items || [], created_at: p.created_at }));
  },
  async getSavedPosts(collection = null) {
    requireMe();
    const saved = db.bookmarks.filter(b => b.user_id === me.id).sort(newest);
    const valid = saved.map(b => ({ col: b.collection || 'All Saved', post: db.posts.find(p => p.id === b.post_id) }))
      .filter(x => x.post && !x.post.is_archived && canViewUser(x.post.user_id));
    const counts = new Map();
    for (const x of valid) counts.set(x.col, (counts.get(x.col) || 0) + 1);
    const collections = [{ name: 'All Saved', count: valid.length },
      ...[...counts.entries()].filter(([k]) => k !== 'All Saved').map(([name, count]) => ({ name, count }))];
    const posts = (!collection || collection === 'All Saved' ? valid : valid.filter(x => x.col === collection))
      .map(x => ({ id: x.post.id, image_url: x.post.image_url, media_type: x.post.media_type || 'image', media_items: x.post.media_items || [], created_at: x.post.created_at }));
    return { posts, collections };
  },
  async getHashtagPosts(tag, { before = null, limit = 30 } = {}) {
    const clean = tag.toLowerCase().replace(/^#/, '');
    const all = db.posts.filter(p => !p.is_archived && canViewUser(p.user_id) && (p.hashtags || []).includes(clean)).sort(newest);
    return { posts: all.filter(p => !before || p.created_at < before).slice(0, limit).map(p => ({ id: p.id, image_url: p.image_url, media_type: p.media_type || 'image', media_items: p.media_items || [], created_at: p.created_at })), count: all.length };
  },
  async getLocationPosts(location, { before = null, limit = 30 } = {}) {
    const clean = location.trim().toLowerCase();
    const all = db.posts.filter(p => !p.is_archived && canViewUser(p.user_id) && (p.location || '').toLowerCase() === clean).sort(newest);
    return { posts: all.filter(p => !before || p.created_at < before).slice(0, limit).map(p => ({ id: p.id, image_url: p.image_url, media_type: p.media_type || 'image', media_items: p.media_items || [], created_at: p.created_at })), count: all.length };
  },
  async searchPosts(q) {
    const clean = q.toLowerCase().trim();
    if (!clean) return [];
    return db.posts.filter(p => !p.is_archived && canViewUser(p.user_id) && (p.caption || '').toLowerCase().includes(clean))
      .sort(newest).slice(0, 36).map(p => ({ id: p.id, image_url: p.image_url, media_type: p.media_type || 'image', media_items: p.media_items || [], created_at: p.created_at }));
  },
  async getPost(id) {
    const p = db.posts.find(x => x.id === id);
    if (!p) return null;
    if (p.is_archived && (!me || p.user_id !== me.id)) return null;
    return canViewUser(p.user_id) ? decorate(p) : null;
  },

  async createPost({ blob, thumbBlob = null, mediaBlobs = null, videoFile = null, durationSec = null, caption = '', filter = 'normal', location = '', tags = [], music = null }) {
    requireMe();
    let image_url, media_items = [];
    if (mediaBlobs && mediaBlobs.length > 1) {
      media_items = [];
      for (const item of mediaBlobs) media_items.push({ url: await shrink(item.blob, 600), filter: item.filter || filter });
      image_url = media_items[0].url;
    } else {
      image_url = await shrink(blob, 640);
    }
    const thumb_url = thumbBlob ? await shrink(thumbBlob, 320) : null;
    const p = {
      id: uid(), user_id: me.id, image_url, thumb_url, media_items, music: music || null,
      caption: caption || null, filter, location: location || null,
      media_type: videoFile ? 'video' : 'image', video_url: videoFile ? URL.createObjectURL(videoFile) : null,
      duration_sec: durationSec || null, is_pinned: false, is_archived: false, comments_disabled: false,
      hashtags: extractHashtags(caption), created_at: new Date().toISOString(),
    };
    db.posts.push(p);
    for (const t of (tags || [])) db.post_tags.push({ id: uid(), post_id: p.id, tagged_user_id: t.user.id, x: t.x, y: t.y, created_at: p.created_at });
    try { save(); } catch (e) { db.posts.pop(); throw e; }
    return p.id;
  },
  async updatePost(id, { caption = '', location = '' }) {
    requireMe();
    const p = db.posts.find(x => x.id === id && x.user_id === me.id);
    if (!p) throw new Error('Post not found.');
    p.caption = caption || null; p.location = location || null; p.hashtags = extractHashtags(caption); save();
    return decorate(p);
  },
  async togglePinPost(id, pinned) {
    requireMe();
    if (pinned && db.posts.filter(p => p.user_id === me.id && p.is_pinned && !p.is_archived).length >= 3) {
      throw new Error('You can pin up to 3 posts. Unpin one first.');
    }
    const p = db.posts.find(x => x.id === id && x.user_id === me.id);
    if (p) { p.is_pinned = !!pinned; save(); }
  },
  async toggleArchivePost(id, archived) {
    requireMe();
    const p = db.posts.find(x => x.id === id && x.user_id === me.id);
    if (p) { p.is_archived = !!archived; if (archived) p.is_pinned = false; save(); }
  },
  async toggleCommentsDisabled(id, disabled) {
    requireMe();
    const p = db.posts.find(x => x.id === id && x.user_id === me.id);
    if (p) { p.comments_disabled = !!disabled; save(); }
  },
  async deletePost(id) {
    requireMe();
    db.posts = db.posts.filter(p => !(p.id === id && p.user_id === me.id));
    db.likes = db.likes.filter(l => l.post_id !== id);
    db.comments = db.comments.filter(c => c.post_id !== id);
    db.post_tags = db.post_tags.filter(t => t.post_id !== id);
    db.bookmarks = db.bookmarks.filter(b => b.post_id !== id); save();
  },
  async addPostTag(postId, userId, x, y) {
    requireMe();
    if (!db.post_tags.some(t => t.post_id === postId && t.tagged_user_id === userId)) {
      db.post_tags.push({ id: uid(), post_id: postId, tagged_user_id: userId, x, y, created_at: new Date().toISOString() }); save();
    }
  },
  async removePostTag(postId, userId) { requireMe(); db.post_tags = db.post_tags.filter(t => !(t.post_id === postId && t.tagged_user_id === userId)); save(); },

  async like(postId) { requireMe(); if (!db.likes.some(l => l.user_id === me.id && l.post_id === postId)) { db.likes.push({ user_id: me.id, post_id: postId, created_at: new Date().toISOString() }); save(); } },
  async unlike(postId) { requireMe(); db.likes = db.likes.filter(l => !(l.user_id === me.id && l.post_id === postId)); save(); },
  async getPostLikes(postId) {
    const mySet = new Set(me ? db.follows.filter(f => f.follower_id === me.id).map(f => f.following_id) : []);
    return db.likes.filter(l => l.post_id === postId).map(l => pub(userById(l.user_id))).filter(Boolean).map(u => ({ ...u, is_following: mySet.has(u.id) }));
  },
  async bookmark(postId, collection = 'All Saved') {
    requireMe();
    const ex = db.bookmarks.find(b => b.user_id === me.id && b.post_id === postId);
    if (ex) ex.collection = collection || 'All Saved';
    else db.bookmarks.push({ user_id: me.id, post_id: postId, collection: collection || 'All Saved', created_at: new Date().toISOString() });
    save();
  },
  async unbookmark(postId) { requireMe(); db.bookmarks = db.bookmarks.filter(b => !(b.user_id === me.id && b.post_id === postId)); save(); },

  async getComments(postId) {
    db.comment_likes = db.comment_likes || [];
    return db.comments.filter(c => c.post_id === postId).sort((a, b) => a.created_at.localeCompare(b.created_at))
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
    requireMe(); db.comment_likes = db.comment_likes || [];
    if (!db.comment_likes.some(l => l.comment_id === commentId && l.user_id === me.id)) { db.comment_likes.push({ user_id: me.id, comment_id: commentId }); save(); }
  },
  async unlikeComment(commentId) { requireMe(); db.comment_likes = (db.comment_likes || []).filter(l => !(l.comment_id === commentId && l.user_id === me.id)); save(); },
  async deleteComment(id) {
    requireMe();
    const c = db.comments.find(x => x.id === id), post = c && db.posts.find(p => p.id === c.post_id);
    if (c && (c.user_id === me.id || post?.user_id === me.id)) { db.comments = db.comments.filter(x => x.id !== id); save(); }
  },

  async getActivity() {
    requireMe();
    const mine = new Map(db.posts.filter(p => p.user_id === me.id).map(p => [p.id, p]));
    const mySet = new Set(db.follows.filter(f => f.follower_id === me.id).map(f => f.following_id));
    const sentSet = new Set(db.follow_requests.filter(r => r.requester_id === me.id).map(r => r.target_id));
    const postOf = id => { const p = mine.get(id); return { id: p.id, image_url: p.image_url, user_id: p.user_id }; };
    return [
      ...db.likes.filter(l => mine.has(l.post_id) && l.user_id !== me.id).map(l => ({ type: 'like', created_at: l.created_at || mine.get(l.post_id).created_at, user: pub(userById(l.user_id)), post: postOf(l.post_id) })),
      ...db.comments.filter(c => mine.has(c.post_id) && c.user_id !== me.id).map(c => ({ type: 'comment', body: c.body, created_at: c.created_at, user: pub(userById(c.user_id)), post: postOf(c.post_id) })),
      ...db.follows.filter(f => f.following_id === me.id).map(f => ({
        type: 'follow', created_at: f.created_at || ago(60 * 24 * 7), user: pub(userById(f.follower_id)),
        is_following: mySet.has(f.follower_id), is_requested: sentSet.has(f.follower_id),
      })),
      ...db.post_tags.filter(t => t.tagged_user_id === me.id).map(t => { const p = db.posts.find(x => x.id === t.post_id); return p && p.user_id !== me.id ? { type: 'tag', created_at: t.created_at, user: pub(userById(p.user_id)), post: { id: p.id, image_url: p.image_url } } : null; }).filter(Boolean),
    ].filter(i => i.user).sort(newest).slice(0, 60);
  },
  async getFollowingActivity() {
    requireMe();
    const fSet = new Set(db.follows.filter(f => f.follower_id === me.id).map(f => f.following_id));
    const postOf = id => { const p = db.posts.find(x => x.id === id); return p && !p.is_archived && canViewUser(p.user_id) ? { id: p.id, image_url: p.image_url, user: pub(userById(p.user_id)) } : null; };
    return [
      ...db.likes.filter(l => fSet.has(l.user_id)).map(l => ({ type: 'like', created_at: l.created_at || ago(60), user: pub(userById(l.user_id)), post: postOf(l.post_id) })).filter(i => i.post),
      ...db.comments.filter(c => fSet.has(c.user_id)).map(c => ({ type: 'comment', body: c.body, created_at: c.created_at, user: pub(userById(c.user_id)), post: postOf(c.post_id) })).filter(i => i.post),
      ...db.follows.filter(f => fSet.has(f.follower_id)).map(f => ({ type: 'follow', created_at: f.created_at || ago(180), user: pub(userById(f.follower_id)), target: pub(userById(f.following_id)) })).filter(i => i.target),
    ].filter(i => i.user).sort(newest).slice(0, 50);
  },

  async searchUsers(q) {
    const s = q.toLowerCase().trim();
    if (!s) return [];
    return db.users.filter(u => (!me || !isBlockedBetween(me.id, u.id)) && (u.username.includes(s) || (u.full_name || '').toLowerCase().includes(s))).slice(0, 25).map(pub);
  },
  async searchHashtags(q = '') {
    const clean = q.toLowerCase().replace(/[^a-z0-9_]/g, '').trim();
    const counts = new Map();
    for (const p of db.posts) if (!p.is_archived && canViewUser(p.user_id)) for (const t of (p.hashtags || [])) if (!clean || t.includes(clean)) counts.set(t, (counts.get(t) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 25).map(([tag, count]) => ({ tag, count }));
  },
  async searchLocations(q = '') {
    const clean = q.toLowerCase().trim();
    const counts = new Map(), labels = new Map();
    for (const p of db.posts) {
      if (!p.location || p.is_archived || !canViewUser(p.user_id)) continue;
      if (clean && !p.location.toLowerCase().includes(clean)) continue;
      const k = p.location.toLowerCase(); counts.set(k, (counts.get(k) || 0) + 1); if (!labels.has(k)) labels.set(k, p.location);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, count]) => ({ location: labels.get(k), count }));
  },

  async searchMusic(term) {
    const q = term.trim();
    if (!q) return [];
    try {
      const json = await new Promise((resolve, reject) => {
        const cb = '__rgDemoMus_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
        const s = document.createElement('script');
        const clean = () => { clearTimeout(t); try { delete window[cb]; } catch {} s.remove(); };
        const t = setTimeout(() => { clean(); reject(new Error('timeout')); }, 7000);
        window[cb] = d => { clean(); resolve(d); };
        s.onerror = () => { clean(); reject(new Error('err')); };
        s.src = `https://itunes.apple.com/search?media=music&entity=song&limit=12&term=${encodeURIComponent(q)}&callback=${cb}`;
        document.head.appendChild(s);
      });
      const list = (json?.results || []).filter(t => t.previewUrl).map(t => ({
        track: t.trackName, artist: t.artistName,
        previewUrl: t.previewUrl.replace(/^http:\/\//i, 'https://'),
        artworkUrl: (t.artworkUrl100 || t.artworkUrl60 || '').replace(/^http:\/\//i, 'https://'),
      }));
      if (list.length) return list;
    } catch {}
    return [
      { track: 'Golden Hour Vibes', artist: 'Analog Tape', previewUrl: '', artworkUrl: '' },
      { track: 'Sunday Film', artist: 'Coastline FM', previewUrl: '', artworkUrl: '' },
      { track: 'Midnight Polaroid', artist: 'Velvet Echo', previewUrl: '', artworkUrl: '' },
    ];
  },

  // ---------- Stories, Close Friends & Highlights ----------
  async getStoriesFeed() {
    requireMe();
    const now = new Date().toISOString();
    const fSet = new Set([me.id, ...db.follows.filter(f => f.follower_id === me.id && !isMuted(f.following_id)).map(f => f.following_id)]);
    const viewMap = new Map((db.story_views || []).filter(v => v.viewer_id === me.id).map(v => [v.story_id, !!v.liked]));
    const grouped = new Map();
    for (const s of (db.stories || []).filter(x => fSet.has(x.user_id) && x.expires_at > now)) {
      if (s.close_friends_only && s.user_id !== me.id && !(db.close_friends || []).some(cf => cf.user_id === s.user_id && cf.friend_id === me.id)) continue;
      const u = pub(userById(s.user_id)); if (!u) continue;
      if (!grouped.has(s.user_id)) grouped.set(s.user_id, { user: u, stories: [], hasUnseen: false, hasCloseFriends: false });
      const g = grouped.get(s.user_id);
      const seen = viewMap.has(s.id) || s.user_id === me.id;
      const liked_by_me = viewMap.get(s.id) === true;
      g.stories.push({ ...s, user: u, seen, liked_by_me });
      if (!seen) g.hasUnseen = true;
      if (s.close_friends_only) g.hasCloseFriends = true;
    }
    return [...grouped.values()].sort((a, b) => (a.user.id === me.id ? -1 : b.user.id === me.id ? 1 : (b.hasUnseen - a.hasUnseen)));
  },
  async createStory({ blob, videoFile = null, durationSec = null, caption = '', filter = 'normal', music = null, closeFriendsOnly = false }) {
    requireMe();
    const s = {
      id: uid(),
      user_id: me.id,
      image_url: await shrink(blob, 640),
      media_type: videoFile ? 'video' : 'image',
      video_url: videoFile ? URL.createObjectURL(videoFile) : null,
      duration_sec: videoFile ? (durationSec || 15) : null,
      caption: caption || null,
      filter,
      music,
      close_friends_only: !!closeFriendsOnly,
      expires_at: ahead(24),
      created_at: new Date().toISOString(),
    };
    db.stories.push(s); save(); return s;
  },
  async deleteStory(id) { requireMe(); db.stories = db.stories.filter(s => !(s.id === id && s.user_id === me.id)); save(); },
  async markStoryViewed(storyId) {
    if (!me) return; db.story_views = db.story_views || [];
    if (!db.story_views.some(v => v.story_id === storyId && v.viewer_id === me.id)) {
      db.story_views.push({ story_id: storyId, viewer_id: me.id, liked: false, liked_at: null, viewed_at: new Date().toISOString() });
      save();
    }
  },
  async setStoryLike(storyId, liked) {
    requireMe(); db.story_views = db.story_views || [];
    let row = db.story_views.find(v => v.story_id === storyId && v.viewer_id === me.id);
    if (!row) {
      row = { story_id: storyId, viewer_id: me.id, liked: !!liked, liked_at: liked ? new Date().toISOString() : null, viewed_at: new Date().toISOString() };
      db.story_views.push(row);
    } else {
      row.liked = !!liked;
      row.liked_at = liked ? new Date().toISOString() : null;
    }
    save();
  },
  async getStoryViews(storyId) {
    requireMe();
    return (db.story_views || [])
      .filter(v => v.story_id === storyId && v.viewer_id !== me.id)
      .sort((a, b) => (b.liked ? 1 : 0) - (a.liked ? 1 : 0) || b.viewed_at.localeCompare(a.viewed_at))
      .map(v => ({ viewed_at: v.viewed_at, liked: !!v.liked, liked_at: v.liked_at || null, user: pub(userById(v.viewer_id)) }))
      .filter(v => v.user);
  },
  async getMyAllStories() { requireMe(); return (db.stories || []).filter(s => s.user_id === me.id).sort(newest); },
  async getCloseFriends() { requireMe(); return (db.close_friends || []).filter(cf => cf.user_id === me.id).map(cf => pub(userById(cf.friend_id))).filter(Boolean); },
  async addCloseFriend(friendId) { requireMe(); db.close_friends = db.close_friends || []; if (!db.close_friends.some(c => c.user_id === me.id && c.friend_id === friendId)) { db.close_friends.push({ user_id: me.id, friend_id: friendId }); save(); } },
  async removeCloseFriend(friendId) { requireMe(); db.close_friends = (db.close_friends || []).filter(c => !(c.user_id === me.id && c.friend_id === friendId)); save(); },
  async getHighlights(userId) {
    return (db.story_highlights || []).filter(h => h.user_id === userId).map(h => ({
      id: h.id, title: h.title, cover_url: h.cover_url,
      stories: (h.story_ids || []).map(sid => db.stories.find(s => s.id === sid)).filter(Boolean).map(s => ({ ...s, user: pub(userById(s.user_id)) })),
    }));
  },
  async createHighlight({ title, storyIds, coverUrl }) {
    requireMe(); const h = { id: uid(), user_id: me.id, title: title.trim(), cover_url: coverUrl, story_ids: [...(storyIds || [])], created_at: new Date().toISOString() };
    db.story_highlights.push(h); save(); return h.id;
  },
  async addStoryToHighlight(highlightId, storyId) {
    requireMe(); const h = db.story_highlights.find(x => x.id === highlightId && x.user_id === me.id);
    if (h && !h.story_ids.includes(storyId)) { h.story_ids.push(storyId); save(); }
  },
  async deleteHighlight(highlightId) { requireMe(); db.story_highlights = db.story_highlights.filter(h => !(h.id === highlightId && h.user_id === me.id)); save(); },

  // ---------- Notes ----------
  async getNotes() {
    requireMe();
    const now = new Date().toISOString();
    const fSet = new Set([me.id, ...db.follows.filter(f => f.follower_id === me.id && !isMuted(f.following_id)).map(f => f.following_id)]);
    return (db.notes || []).filter(n => fSet.has(n.user_id) && n.expires_at > now)
      .map(n => ({ ...n, user: pub(userById(n.user_id)) })).filter(n => n.user)
      .sort((a, b) => (a.user_id === me.id ? -1 : b.user_id === me.id ? 1 : b.created_at.localeCompare(a.created_at)));
  },
  async setNote(body) {
    requireMe(); db.notes = (db.notes || []).filter(n => n.user_id !== me.id);
    db.notes.push({ user_id: me.id, body: body.trim(), expires_at: ahead(24), created_at: new Date().toISOString() }); save();
  },
  async clearNote() { requireMe(); db.notes = (db.notes || []).filter(n => n.user_id !== me.id); save(); },

  // ---------- Direct Messages ----------
  async getDirectUnreadCount() { return me ? db.direct_messages.filter(m => m.recipient_id === me.id && !m.read_at).length : 0; },
  async getDirectInbox() {
    requireMe();
    const mine = db.direct_messages.filter(m => m.sender_id === me.id || m.recipient_id === me.id).sort(newest);
    const map = new Map();
    for (const m of mine) {
      const peer = pub(userById(m.sender_id === me.id ? m.recipient_id : m.sender_id));
      if (!peer) continue;
      const isUnread = m.recipient_id === me.id && !m.read_at;
      if (!map.has(peer.id)) map.set(peer.id, { user: peer, last: m, unread: isUnread ? 1 : 0 });
      else if (isUnread) map.get(peer.id).unread++;
    }
    return [...map.values()];
  },
  async getMutuals() {
    requireMe();
    const myFollowing = new Set(db.follows.filter(f => f.follower_id === me.id).map(f => f.following_id));
    const myFollowers = new Set(db.follows.filter(f => f.following_id === me.id).map(f => f.follower_id));
    return db.users
      .filter(u => u.id !== me.id && myFollowing.has(u.id) && myFollowers.has(u.id) && !isBlockedBetween(me.id, u.id))
      .map(u => ({ ...pub(u), is_following: true, is_mutual: true }));
  },
  async getDirectThread(otherUserId) {
    requireMe();
    const peer = pub(userById(otherUserId));
    const isMutual = db.follows.some(f => f.follower_id === me.id && f.following_id === otherUserId)
      && db.follows.some(f => f.follower_id === otherUserId && f.following_id === me.id);
    const messages = db.direct_messages
      .filter(m => (m.sender_id === me.id && m.recipient_id === otherUserId) || (m.sender_id === otherUserId && m.recipient_id === me.id))
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map(m => {
        if (m.recipient_id === me.id && !m.read_at) m.read_at = new Date().toISOString();
        const sp = m.shared_post_id ? db.posts.find(x => x.id === m.shared_post_id) : null;
        return { ...m, shared_post: sp ? { id: sp.id, image_url: sp.image_url, caption: sp.caption, user: pub(userById(sp.user_id)) } : null };
      });
    save(); return { peer, messages, isMutual };
  },
  async markDirectRead(otherUserId) {
    if (!me) return;
    for (const m of db.direct_messages) if (m.sender_id === otherUserId && m.recipient_id === me.id && !m.read_at) m.read_at = new Date().toISOString();
    save();
  },
  subscribeDirect() { return () => {}; },
  async deleteDirectMessage(id) { requireMe(); db.direct_messages = db.direct_messages.filter(m => !(m.id === id && m.sender_id === me.id)); save(); },
  async reactDirectMessage(id, emoji) {
    requireMe();
    const m = db.direct_messages.find(x => x.id === id && x.recipient_id === me.id);
    if (m) { m.reaction = emoji || null; m.liked_by_recipient = emoji === '♥'; save(); }
  },
  async toggleDirectHeart(id, liked) { return this.reactDirectMessage(id, liked ? '♥' : null); },
  subscribeDirectTyping() { return { sendTyping() {}, unsubscribe() {} }; },
  async sendDirectMessage({ recipientId, body = '', imageBlob = null, sharedPostId = null, replyToId = null }) {
    requireMe();
    const mutual = db.follows.some(f => f.follower_id === me.id && f.following_id === recipientId)
      && db.follows.some(f => f.follower_id === recipientId && f.following_id === me.id);
    if (!mutual) throw new Error('You can only message mutuals (people who follow you back).');
    const m = {
      id: uid(), sender_id: me.id, recipient_id: recipientId,
      body: body.trim() || null, image_url: imageBlob ? await shrink(imageBlob, 640) : null,
      shared_post_id: sharedPostId || null, reply_to_id: replyToId || null,
      reaction: null, liked_by_recipient: false, read_at: null, created_at: new Date().toISOString(),
    };
    db.direct_messages.push(m); save();
    const sp = m.shared_post_id ? db.posts.find(x => x.id === m.shared_post_id) : null;
    return { ...m, shared_post: sp ? { id: sp.id, image_url: sp.image_url, caption: sp.caption, user: pub(userById(sp.user_id)) } : null };
  },

  // ---------- Group Chats ----------
  async createGroupChat({ name, memberIds }) {
    requireMe();
    const g = { id: uid(), name: name.trim(), created_by: me.id, member_ids: [...new Set([me.id, ...(memberIds || [])])], created_at: new Date().toISOString() };
    db.group_chats.push(g); save(); return g;
  },
  async getGroupInbox() {
    requireMe();
    return (db.group_chats || []).filter(g => g.member_ids.includes(me.id)).map(g => {
      const msgs = (db.group_messages || []).filter(m => m.group_id === g.id).sort(newest);
      return { id: g.id, name: g.name, created_at: g.created_at, members: g.member_ids.map(id => pub(userById(id))).filter(Boolean), last: msgs[0] || null };
    }).sort((a, b) => (b.last?.created_at || b.created_at).localeCompare(a.last?.created_at || a.created_at));
  },
  async getGroupThread(groupId) {
    requireMe();
    const g = (db.group_chats || []).find(x => x.id === groupId);
    if (!g) return { group: null, members: [], messages: [] };
    const messages = (db.group_messages || []).filter(m => m.group_id === groupId).sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map(m => {
        const sp = m.shared_post_id ? db.posts.find(x => x.id === m.shared_post_id) : null;
        return { ...m, sender: pub(userById(m.sender_id)), shared_post: sp ? { id: sp.id, image_url: sp.image_url, caption: sp.caption, user: pub(userById(sp.user_id)) } : null };
      });
    return { group: g, members: g.member_ids.map(id => pub(userById(id))).filter(Boolean), messages };
  },
  async sendGroupMessage({ groupId, body = '', imageBlob = null, sharedPostId = null, replyToId = null }) {
    requireMe();
    const m = {
      id: uid(), group_id: groupId, sender_id: me.id,
      body: body.trim() || null, image_url: imageBlob ? await shrink(imageBlob, 640) : null,
      shared_post_id: sharedPostId || null, reply_to_id: replyToId || null,
      reaction: null, created_at: new Date().toISOString(),
    };
    db.group_messages.push(m); save();
    const sp = m.shared_post_id ? db.posts.find(x => x.id === m.shared_post_id) : null;
    return { ...m, sender: pub(me), shared_post: sp ? { id: sp.id, image_url: sp.image_url, caption: sp.caption, user: pub(userById(sp.user_id)) } : null };
  },
  async reactGroupMessage(id, emoji) { requireMe(); const m = (db.group_messages || []).find(x => x.id === id); if (m) { m.reaction = emoji || null; save(); } },
  async deleteGroupMessage(id) { requireMe(); db.group_messages = (db.group_messages || []).filter(m => !(m.id === id && m.sender_id === me.id)); save(); },
  async leaveGroup(groupId) { requireMe(); const g = (db.group_chats || []).find(x => x.id === groupId); if (g) { g.member_ids = g.member_ids.filter(id => id !== me.id); save(); } },
  subscribeGroup() { return () => {}; },

  async submitReport({ targetType, targetId, reason, details = '' }) {
    requireMe(); db.reports.push({ id: uid(), reporter_id: me.id, target_type: targetType, target_id: targetId, reason, details, created_at: new Date().toISOString() }); save();
  },
  async savePushSubscription() {},
  async deletePushSubscription() {},
  async sendTestPush() { return { ok: true, sent: 1, demo: true }; },
  subscribeLiveNotifications() { return () => {}; },
};

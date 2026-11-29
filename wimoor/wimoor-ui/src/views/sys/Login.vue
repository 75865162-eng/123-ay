<template>
  <div class="moocy-site">
    <!-- 顶部：品牌标识 + 简洁导航（无任何注册入口） -->
    <header class="mc-header">
      <div class="mc-wrap mc-header-inner">
        <div class="mc-brand">
          <img src="/moocy-logo.png" alt="MOOCY" class="mc-logo" />
          <span class="mc-brand-name">MOOCY</span>
        </div>
        <nav class="mc-nav">
          <a href="#product" class="mc-nav-link">Product</a>
          <a href="#about" class="mc-nav-link">About</a>
          <a href="/privacy-policy.html" class="mc-nav-link">Privacy Policy</a>
        </nav>
      </div>
    </header>

    <!-- Hero：品牌标语 + 真实产品场景图 -->
    <section class="mc-hero">
      <div class="mc-wrap mc-hero-inner">
        <div class="mc-hero-copy">
          <p class="mc-eyebrow">OUTDOOR WATER GEAR</p>
          <h1 class="mc-hero-title">Made for the water.<br />Built for the everyday.</h1>
          <p class="mc-hero-sub">
            MOOCY makes practical accessories for kayaking and time on the water —
            straightforward gear, designed to be useful and made to last.
          </p>
          <a href="#product" class="mc-btn-primary">Explore the product</a>
        </div>
        <div class="mc-hero-media">
          <img src="/products/moocy/canopy-5.jpg" alt="MOOCY kayak sun shade canopy in use" />
        </div>
      </div>
    </section>

    <!-- 产品展示：真实产品 + 基础数据 -->
    <section id="product" class="mc-section mc-product">
      <div class="mc-wrap">
        <div class="mc-section-head">
          <p class="mc-eyebrow">THE PRODUCT</p>
          <h2 class="mc-section-title">Kayak Sun Shade Canopy</h2>
          <p class="mc-section-desc">
            A simple, adjustable canopy that keeps the sun off while you stay on the water.
          </p>
        </div>

        <div class="mc-product-grid">
          <div class="mc-product-media">
            <img src="/products/moocy/canopy-1.jpg" alt="MOOCY Kayak Sun Shade Canopy" />
          </div>
          <div class="mc-product-info">
            <h3 class="mc-product-name">Kayak Sun Shade Canopy</h3>
            <div class="mc-rating">
              <span class="mc-stars">★★★☆☆</span>
              <span class="mc-rating-text">3.5 / 5 · 236 ratings</span>
            </div>
            <p class="mc-product-desc">
              An adjustable sun shade designed for sit-on-top kayaks. It sets up without tools,
              folds down compactly, and is made for long days outdoors.
            </p>
            <dl class="mc-specs">
              <div><dt>Brand</dt><dd>MOOCY</dd></div>
              <div><dt>Category</dt><dd>Sports &amp; Outdoors</dd></div>
              <div><dt>Use</dt><dd>Kayaking / Fishing</dd></div>
              <div><dt>ASIN</dt><dd>B092W782SF</dd></div>
            </dl>
          </div>
        </div>

        <!-- 细节图库 -->
        <div class="mc-gallery">
          <img src="/products/moocy/canopy-2.jpg" alt="Canopy detail" />
          <img src="/products/moocy/canopy-3.jpg" alt="Canopy detail" />
          <img src="/products/moocy/canopy-4.jpg" alt="Canopy detail" />
          <img src="/products/moocy/canopy-6.jpg" alt="Canopy detail" />
        </div>
      </div>
    </section>

    <!-- 关于：slogan + 平实介绍 -->
    <section id="about" class="mc-section mc-about">
      <div class="mc-wrap mc-about-inner">
        <p class="mc-eyebrow">ABOUT MOOCY</p>
        <h2 class="mc-section-title">Good gear should get out of the way.</h2>
        <p class="mc-about-text">
          MOOCY is a small outdoor brand focused on a few things we know well. We keep our
          product line short, listen to the people who use it, and improve one detail at a time.
          Nothing more complicated than that.
        </p>
        <div class="mc-slogans">
          <div class="mc-slogan">
            <span class="mc-slogan-mark">01</span>
            <p>Practical by design.</p>
          </div>
          <div class="mc-slogan">
            <span class="mc-slogan-mark">02</span>
            <p>Made for real use.</p>
          </div>
          <div class="mc-slogan">
            <span class="mc-slogan-mark">03</span>
            <p>Simple, and built to last.</p>
          </div>
        </div>
      </div>
    </section>

    <!-- 页脚 -->
    <footer class="mc-footer">
      <div class="mc-wrap mc-footer-inner">
        <div class="mc-footer-brand">
          <img src="/moocy-logo.png" alt="MOOCY" class="mc-logo mc-logo-sm" />
          <span>© 2026 MOOCY. All rights reserved.</span>
        </div>
        <div class="mc-footer-links">
          <a href="/privacy-policy.html">Privacy Policy</a>
        </div>
      </div>
    </footer>

    <!-- 右下角登录入口（悬浮按钮，点击展开） -->
    <div class="mc-login-dock">
      <button class="mc-login-fab" type="button" @click="showLogin = true" aria-label="Internal Login">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
          <polyline points="10 17 15 12 10 7" />
          <line x1="15" y1="12" x2="3" y2="12" />
        </svg>
        <span>Internal Login</span>
      </button>
    </div>

    <!-- 登录对话框（tiaotiao 卡片视觉，认证逻辑原样保留） -->
    <el-dialog v-model="showLogin" width="420px" class="mc-login-dialog tt-login-card" :append-to-body="true">
      <template #header>
        <div class="tt-login-head">
          <div class="tt-login-badge" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="11" width="18" height="11" rx="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
          </div>
          <div class="tt-login-heading">
            <span class="tt-login-title">Account Login</span>
            <span class="tt-login-sub">Internal access</span>
          </div>
        </div>
      </template>
      <el-form class="mc-login-form tt-login-form" ref="form" :model="form" label-position="top" size="normal">
        <el-form-item label="Account" class="tt-field">
          <el-input v-model="form.account" @keydown.enter="userLogin" :autofocus="true" size="large" placeholder="Account" clearable />
        </el-form-item>
        <el-form-item label="Password" class="tt-field">
          <el-input v-model="form.password" @keydown.enter="userLogin" size="large" show-password placeholder="Password" />
        </el-form-item>
        <el-form-item class="tt-actions">
          <el-button class="tt-submit" type="primary" size="large" @click="submitLogin">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="tt-submit-icon">
              <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
              <polyline points="10 17 15 12 10 7" />
              <line x1="15" y1="12" x2="3" y2="12" />
            </svg>
            Login
          </el-button>
          <div class="tt-links">
            <el-button type="info" link @click.stop="bindMFA">MFA Login</el-button>
            <el-button type="info" link @click="goResetPassword">Forgot password</el-button>
          </div>
        </el-form-item>
      </el-form>
    </el-dialog>

    <!-- MFA 对话框（原逻辑保留） -->
    <el-dialog
      v-model="dialogVisible"
      title="MFA Login"
      width="350"
      :before-close="handleClose"
      :append-to-body="true"
    >
      <el-space direction="vertical" alignment="normal" v-if="isshow">
        <el-switch
          v-model="mfaState"
          @change="mfaOpen"
          active-text="Bind MFA"
        />
        <div class="font-extraSmall" style="margin-bottom:24px">首次登录需绑定MFA,再次绑定需重新扫码！</div>
      </el-space>
      <el-space direction="vertical" alignment="normal" v-else>
        <div>请使用Google Authenticator扫描二维码</div>
        <div class="font-extraSmall">可使用微信搜索兼容Google Authenticator的密码验证器</div>
        <el-image :src="mfacode"></el-image>
      </el-space>
      <el-input :prefix-icon="Lock" v-model="form.mfa" clearable @keydown.enter="userLogin" size="large" placeholder="MFA 编码">
        <template #prefix>
          <el-icon class="font-medium el-input__icon"><lock /></el-icon>
        </template>
      </el-input>
      <div class="font-extraSmall m-t-8">Google Authenticator中获取MFA编码</div>
      <template #footer>
        <div class="dialog-footer">
          <el-button @click="dialogVisible = false">关闭</el-button>
          <el-button type="primary" @click="submitLogin">登录</el-button>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script>
import { Lock, User } from '@element-plus/icons-vue';
import request from "@/utils/request.js";
import store from '@/store/index';
import loginApi from '@/api/sys/login.js';
import { ElMessage } from "element-plus";
    export default {
        name: "Login",
        components:{
            User,Lock
        },
        data(){
            return{
                form:{},
                showLogin:false,
                dialogVisible:false,
                mfacode:"",
                mfaState:false,
                isshow:true,
            }
        },
        methods:{
            handleClose(){
                this.dialogVisible = false;
            },
            submitLogin(){
                if(this.$route.query && this.$route.query.openid && this.$route.query.appType){
                    this.thirdValid();
                }else{
                    this.userLogin();
                }
            },
            bindMFA(){
                var self=this;
                self.dialogVisible=true;
            },
            thirdValid(){
                let self=this;
                var openid=self.$route.query.openid;
                var sessionid=self.$route.query.sessionid;
                var data={'openid': openid,
                          'email':self.form.account,
                          'password':self.form.password};
                data.jsessionid=sessionid;
                data.appType=self.$route.query.appType;
                loginApi.verifyWechatApp(data).then(res => {
                    var data=res.data?res.data:res;
                    if(data){
                        let jsid=data.jsessionid;
                        localStorage.setItem("jsessionid",jsid);
                        var time=new Date().getTime();
                        localStorage.setItem("jsessiontime",time);
                        store.dispatch("jessionStore/setJessionTime",time);
                        localStorage.setItem("logintype",self.$route.query.appType);
                        store.commit('setSessionid',jsid);
                        localStorage.setStorage("JSessionId", jsid);
                        self.$router.push("/home");
                    }else{
                        this.$message({
                            type:"error",
                            message:"请输入正确的账号或密码！!"+res.msg
                        });
                    }
                });
            },
            userLogin(){
                if(!this.form.account || !this.form.password){
                    this.$message({
                        type:"warning",
                        message:"请输入账号和密码！"
                    });
                    return;
                }
                request.post("/admin/api/v1/auth/login",this.form).then(res=>{
                    if(res.data){
                        this.$message({
                            type:"success",
                            message:"登录成功!"
                        });
                        let path =sessionStorage.getItem("old_url_before_login");
                        localStorage.setItem("jsessionid",res.data.session);
                        var time=new Date().getTime();
                        localStorage.setItem("jsessiontime",time);
                        store.dispatch("jessionStore/setJessionTime",time);
                        localStorage.setItem("logintype","api");
                        if(path){
                            if(path.indexOf("auth/getJSession")>0||path.indexOf("ssologin")>0||path=="/"||path=="/login"){
                                this.$router.push("/home");
                            }else if(this.$router.resolve(path).matched.length>0){
                                this.$router.push(path);
                            }else{
                                this.$router.push("/home");
                            }
                        }else{
                            this.$router.push("/home");
                        }
                    }else{
                        if(res.msg){
                            this.$message({
                                type:"error",
                                message:"登录失败!"+res.msg
                            });
                        }else{
                            this.$message({
                                type:"error",
                                message:"登录失败!"
                            });
                        }
                    }
                }).catch(err=>{
                    if(err && err.msg){
                        this.$message({
                            type:"error",
                            message:"登录失败!"+err.msg
                        });
                    }
                });
            },
            goResetPassword(){
                this.$router.push("/resetPassword");
            },
            mfaOpen(){
                request.post("/admin/api/v1/auth/mfacode",this.form).then(res=>{
                    this.mfacode=res.data;
                });
                this.$nextTick(() => {
                  this.isshow = false;
                });
            }
        },
        mounted() {
            let jsessionid= localStorage.getItem("jsessionid");
            if(jsessionid){
                 this.$router.push("/home");
            }
        }
    }
</script>

<style scoped>
  :root{
    --mc-ink:#14232b;
    --mc-muted:#5d6b73;
    --mc-ocean:#0f4d63;
    --mc-sand:#e8a24a;
    --mc-line:#e4e9ec;
  }
  .moocy-site{
    --mc-ink:#14232b;
    --mc-muted:#5d6b73;
    --mc-ocean:#0f4d63;
    --mc-sand:#e8a24a;
    --mc-line:#e4e9ec;
    background:#ffffff;
    color:var(--mc-ink);
    font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
  }
  .mc-wrap{width:min(1160px,92%);margin:0 auto;}
  .mc-header{
    position:sticky;top:0;z-index:20;background:rgba(255,255,255,.96);
    border-bottom:1px solid var(--mc-line);backdrop-filter:blur(8px);
  }
  .mc-header-inner{display:flex;align-items:center;justify-content:space-between;height:72px;}
  .mc-brand{display:flex;align-items:center;gap:12px;}
  .mc-logo{height:40px;width:auto;display:block;}
  .mc-logo-sm{height:32px;}
  .mc-brand-name{font-weight:700;font-size:20px;letter-spacing:4px;color:var(--mc-ocean);}
  .mc-nav{display:flex;gap:32px;}
  .mc-nav-link{color:var(--mc-muted);text-decoration:none;font-size:14px;transition:color .2s;}
  .mc-nav-link:hover{color:var(--mc-ocean);}
  .mc-hero{background:linear-gradient(180deg,#f4f8fa 0%,#ffffff 100%);}
  .mc-hero-inner{display:grid;grid-template-columns:1fr 1fr;gap:56px;align-items:center;padding:88px 0 96px;}
  .mc-eyebrow{font-size:12px;font-weight:700;letter-spacing:3px;color:var(--mc-sand);margin:0 0 18px;text-transform:uppercase;}
  .mc-hero-title{font-size:46px;line-height:1.18;font-weight:600;margin:0 0 22px;color:var(--mc-ink);}
  .mc-hero-sub{font-size:16px;line-height:1.8;color:var(--mc-muted);margin:0 0 32px;max-width:460px;}
  .mc-btn-primary{
    display:inline-block;background:var(--mc-ocean);color:#fff;text-decoration:none;
    padding:13px 28px;border-radius:6px;font-size:14px;font-weight:600;transition:background .2s;
  }
  .mc-btn-primary:hover{background:#0c3d4f;}
  .mc-hero-media{border-radius:12px;overflow:hidden;box-shadow:0 18px 50px rgba(15,77,99,.12);}
  .mc-hero-media img{display:block;width:100%;height:420px;object-fit:cover;}
  .mc-section{padding:96px 0;}
  .mc-section-head{text-align:center;max-width:640px;margin:0 auto 56px;}
  .mc-section-title{font-size:32px;font-weight:600;margin:0 0 16px;color:var(--mc-ink);}
  .mc-section-desc{font-size:16px;line-height:1.8;color:var(--mc-muted);margin:0;}
  .mc-product{background:#fff;}
  .mc-product-grid{display:grid;grid-template-columns:1.1fr .9fr;gap:56px;align-items:center;}
  .mc-product-media{background:#f6f9fa;border-radius:12px;padding:36px;}
  .mc-product-media img{display:block;width:100%;height:auto;object-fit:contain;}
  .mc-product-name{font-size:26px;font-weight:600;margin:0 0 14px;}
  .mc-rating{display:flex;align-items:center;gap:12px;margin-bottom:20px;}
  .mc-stars{color:var(--mc-sand);font-size:18px;letter-spacing:2px;}
  .mc-rating-text{font-size:13px;color:var(--mc-muted);}
  .mc-product-desc{font-size:15px;line-height:1.8;color:var(--mc-muted);margin:0 0 28px;}
  .mc-specs{margin:0;border-top:1px solid var(--mc-line);}
  .mc-specs>div{display:flex;justify-content:space-between;padding:12px 0;border-bottom:1px solid var(--mc-line);font-size:14px;}
  .mc-specs dt{color:var(--mc-muted);margin:0;}
  .mc-specs dd{margin:0;font-weight:600;color:var(--mc-ink);}
  .mc-gallery{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin-top:56px;}
  .mc-gallery img{width:100%;height:200px;object-fit:cover;border-radius:8px;background:#f6f9fa;}
  .mc-about{background:var(--mc-ocean);color:#fff;}
  .mc-about .mc-eyebrow{color:var(--mc-sand);}
  .mc-about .mc-section-title{color:#fff;}
  .mc-about-inner{text-align:center;}
  .mc-about-text{font-size:16px;line-height:1.9;color:rgba(255,255,255,.82);max-width:720px;margin:0 auto 48px;}
  .mc-slogans{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;}
  .mc-slogan{border:1px solid rgba(255,255,255,.18);border-radius:10px;padding:28px 20px;}
  .mc-slogan-mark{display:block;font-size:13px;color:var(--mc-sand);margin-bottom:12px;}
  .mc-slogan p{margin:0;font-size:17px;font-weight:500;}
  .mc-footer{border-top:1px solid var(--mc-line);padding:36px 0;background:#fff;}
  .mc-footer-inner{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:16px;}
  .mc-footer-brand{display:flex;align-items:center;gap:14px;color:var(--mc-muted);font-size:13px;}
  .mc-footer-links a{color:var(--mc-muted);font-size:13px;text-decoration:none;}
  .mc-footer-links a:hover{color:var(--mc-ocean);}
  .mc-login-dock{position:fixed;right:20px;bottom:20px;z-index:30;}
  .mc-login-fab{
    display:flex;align-items:center;gap:6px;background:rgba(120,124,130,.10);color:#90969e;border:1px solid rgba(120,124,130,.22);
    border-radius:999px;padding:8px 14px;font-size:12px;font-weight:400;cursor:pointer;
    box-shadow:none;transition:background .2s,color .2s;opacity:.85;
  }
  .mc-login-fab:hover{background:rgba(120,124,130,.18);color:#6f757d;opacity:1;}
  .mc-login-form{padding:8px 4px 0;}
  .font-extraSmall{font-size:12px;}
  .m-t-8{margin-top:8px;}
  .flex-center-between{display:flex;align-items:center;justify-content:space-between;}
  @media(max-width:900px){
    .mc-hero-inner,.mc-product-grid{grid-template-columns:1fr;gap:36px;}
    .mc-hero-title{font-size:36px;}
    .mc-hero-media img{height:300px;}
    .mc-gallery{grid-template-columns:repeat(2,1fr);}
    .mc-slogans{grid-template-columns:1fr;}
    .mc-nav{gap:18px;}
  }
  @media(max-width:560px){
    .mc-brand-name{display:none;}
    .mc-nav-link{font-size:12px;}
    .mc-hero-title{font-size:30px;}
    .mc-gallery{grid-template-columns:1fr 1fr;}
    .mc-gallery img{height:140px;}
  }
</style>

<!-- 登录卡片视觉：el-dialog 使用 append-to-body，需用全局样式命中弹窗内部 DOM -->
<style>
  .tt-login-card.el-dialog{
    --tt-ocean:#0f4d63;
    --tt-ink:#14232b;
    --tt-muted:#5d6b73;
    --tt-line:#e4e9ec;
    border-radius:12px;
    box-shadow:0 18px 50px rgba(20,35,43,.18);
    overflow:hidden;
    padding:0;
  }
  .tt-login-card .el-dialog__header{padding:24px 24px 0;margin-right:0;}
  .tt-login-card .el-dialog__headerbtn{top:20px;right:18px;}
  .tt-login-card .el-dialog__body{padding:16px 24px 24px;}
  .tt-login-head{display:flex;align-items:center;gap:12px;}
  .tt-login-badge{
    width:40px;height:40px;flex:0 0 40px;border-radius:8px;
    background:var(--tt-ocean);color:#fff;display:flex;align-items:center;justify-content:center;
  }
  .tt-login-heading{display:flex;flex-direction:column;gap:2px;}
  .tt-login-title{font-size:16px;font-weight:600;color:var(--tt-ink);}
  .tt-login-sub{font-size:12px;color:var(--tt-muted);}
  .tt-login-form .el-form-item{margin-bottom:16px;}
  .tt-login-form .el-form-item__label{
    font-size:13px;font-weight:600;color:var(--tt-ink);line-height:1.4;padding:0 0 6px;
  }
  .tt-login-form .el-input__wrapper{
    border-radius:8px;box-shadow:0 0 0 1px var(--tt-line) inset;padding:2px 12px;
  }
  .tt-login-form .el-input__wrapper.is-focus{box-shadow:0 0 0 1px var(--tt-ocean) inset !important;}
  .tt-login-form .el-input__inner{height:38px;font-size:14px;}
  .tt-login-form .tt-actions{margin-bottom:0;}
  .tt-login-form .tt-submit.el-button{
    width:100%;height:42px;border-radius:8px;background:var(--tt-ocean);border-color:var(--tt-ocean);
    font-size:14px;font-weight:600;margin-top:4px;
  }
  .tt-login-form .tt-submit.el-button:hover,
  .tt-login-form .tt-submit.el-button:focus{background:#0c3d4f;border-color:#0c3d4f;}
  .tt-submit-icon{margin-right:6px;vertical-align:-3px;}
  .tt-login-form .tt-links{display:flex;align-items:center;justify-content:space-between;margin-top:10px;}
  .tt-login-form .tt-links .el-button{font-size:12px;color:var(--tt-muted);padding:0;}
  .tt-login-form .tt-links .el-button:hover{color:var(--tt-ocean);}
</style>

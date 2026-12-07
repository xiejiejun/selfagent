// 统一「快速输入卡」：一句话输入 + 左侧 ghost 次要操作 + 右下实心主操作 + 卡外一行辅助说明。
// 记录页、饮食页共用；新增「写一句话」入口直接复用，只传文案与回调。
Component({
  data: { focused: false },
  properties: {
    value: { type: String, value: '' },
    placeholder: { type: String, value: '' },
    hint: { type: String, value: '' },
    tip: { type: String, value: '' },
    mainText: { type: String, value: '保存' },
    mainOff: { type: Boolean, value: false },
    maxlength: { type: Number, value: 600 },
    // [{ key, label, on }]
    ghosts: { type: Array, value: [] }
  },

  methods: {
    onFocus() { this.setData({ focused: true }); },
    onBlur() { this.setData({ focused: false }); },
    onInput(e) {
      this.triggerEvent('input', { value: e.detail.value });
    },
    onGhost(e) {
      this.triggerEvent('action', { key: e.currentTarget.dataset.key });
    },
    onSubmit() {
      if (this.data.mainOff) return;
      this.triggerEvent('submit', {});
    },
    onHint() {
      if (!this.data.hint) return;
      this.triggerEvent('hint', {});
    }
  }
});

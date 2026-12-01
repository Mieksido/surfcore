/* Roll once per completed idle loop; an action ending is not another draw. */
export const createAmbientActionPolicy = (random = Math.random) => {
  return {
    completedIdle() {
      if(random()>=.3)return null;
      return random()<.5?'home-action-1':'home-action-2';
    },
  };
};
